package dev.slimevr.diagnostics

import com.google.flatbuffers.FlatBufferBuilder
import dev.slimevr.VRServer
import dev.slimevr.diagnostics.hid.WirelessPoseMonitor
import dev.slimevr.diagnostics.logging.TestDebugLog
import dev.slimevr.diagnostics.serial.ConsoleClient
import dev.slimevr.diagnostics.serial.ConsoleTarget
import dev.slimevr.diagnostics.serial.PortInfo
import dev.slimevr.diagnostics.serial.PortKind
import dev.slimevr.diagnostics.serial.SmolPairDevice
import dev.slimevr.diagnostics.serial.SmolPairResult
import dev.slimevr.diagnostics.serial.SmolRfBoard
import dev.slimevr.diagnostics.serial.SmolRfDebugLog
import dev.slimevr.diagnostics.serial.SmolRfDirection
import dev.slimevr.diagnostics.serial.SmolRfFailure
import dev.slimevr.diagnostics.serial.SmolRfHistory
import dev.slimevr.diagnostics.serial.SmolRfMode
import dev.slimevr.diagnostics.serial.SmolRfResult
import dev.slimevr.diagnostics.wire.*
import dev.slimevr.protocol.GenericConnection
import io.eiren.util.logging.LogManager
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val MAX_SMOL_NAME_LENGTH = 12

private fun createSerialDevice(fbb: FlatBufferBuilder, port: PortInfo): Int {
	val portOffset = fbb.createString(port.portLocation)
	val nameOffset = fbb.createString(port.descriptivePortName)
	val portType = when (port.kind) {
		PortKind.SMOL_RECEIVER, PortKind.OTHER_RECEIVER -> SerialDeviceType.HID_RECEIVER
		PortKind.SMOL_TRACKER, PortKind.OTHER_TRACKER -> SerialDeviceType.HID_TRACKER
		PortKind.SERIAL -> SerialDeviceType.ESP_TRACKER
	}

	val usbInfoOffset = port.usbInfo?.let { info ->
		val properties = info.windowsProperties.map { (name, value) ->
			SerialDeviceUsbProperty.createSerialDeviceUsbProperty(fbb, fbb.createString(name), fbb.createString(value))
		}
		val propertiesOffset = if (properties.isEmpty()) 0 else SerialDeviceUsbInfo.createWindowsPropertiesVector(fbb, properties.toIntArray())
		SerialDeviceUsbInfo.createSerialDeviceUsbInfo(
			fbb,
			info.productName?.let(fbb::createString) ?: 0,
			info.serialSuffix?.let(fbb::createString) ?: 0,
			info.arrivedAt?.let(fbb::createString) ?: 0,
			info.driverProblem,
			port.vendorId,
			port.productId,
			info.revision?.let(fbb::createString) ?: 0,
			info.driverService?.let(fbb::createString) ?: 0,
			info.serialNumber?.let(fbb::createString) ?: 0,
			propertiesOffset,
		)
	} ?: 0
	return SerialDevice.createSerialDevice(fbb, portOffset, nameOffset, portType, usbInfoOffset)
}

class DiagnosticHandler internal constructor(private val server: DiagnosticHost) {
	constructor(server: VRServer) : this(ServerDiagnosticHost(server))

	private val smolHardwareId = Regex("(?!0{12})[0-9A-F]{12}")
	// Preserve command/close ordering without blocking the server tracking thread.
	@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
	private val consoleIo = Dispatchers.IO.limitedParallelism(1)
	private val consolePort = Regex("COM[1-9][0-9]{0,5}")
	private val serialIoScope = CoroutineScope(Dispatchers.IO)
	private val rfRun = AtomicReference<RfRun?>()

	private data class RfRun(val owner: UUID, val requestId: Long, val stopped: AtomicBoolean = AtomicBoolean())

	fun receive(conn: GenericConnection, bytes: ByteBuffer): Boolean {
		if (conn.context.closed) return false
		val frame = DiagnosticWire.request(bytes) ?: return false
		try {
			when (frame.messageType()) {
				DiagnosticMessage.SmolConsoleRequest -> onSmolConsoleRequest(conn, frame)
				DiagnosticMessage.SmolFirmwareReadRequest -> onSmolFirmwareReadRequest(conn, frame)
				DiagnosticMessage.SmolTrackerNameRequest -> onSmolTrackerNameRequest(conn, frame)
				DiagnosticMessage.SmolPairRequest -> onSmolPairRequest(conn, frame)
				DiagnosticMessage.SmolRfTestRequest -> onSmolRfTestRequest(conn, frame)
				DiagnosticMessage.SmolRfTestStopRequest -> onSmolRfTestStopRequest(conn, frame)
				DiagnosticMessage.SmolRfHistoryRequest -> onSmolRfHistoryRequest(conn, frame)
				DiagnosticMessage.SerialDevicesRequest -> onRequestSerialDevices(conn)
				else -> return false
			}
		} catch (_: IndexOutOfBoundsException) {
			return false
		} catch (_: IllegalArgumentException) {
			return false
		}
		return true
	}

	private fun onRequestSerialDevices(conn: GenericConnection) {
		val fbb = FlatBufferBuilder(512)
		val ports = try {
			server.serial.ports().map { createSerialDevice(fbb, it) }.toIntArray()
		} catch (e: Exception) {
			LogManager.severe("Could not enumerate diagnostic ports", e)
			intArrayOf()
		}
		val devices = SerialDevicesResponse.createDevicesVector(fbb, ports.reversedArray())
		// The live device list belongs to the server thread. Keep the OS scan off it.
		server.queueTask {
			if (conn.context.closed) return@queueTask
			val sources = server.sources().map {
				HidSource.createHidSource(
					fbb, it.id, fbb.createString(it.hardwareId),
					it.serial?.let(fbb::createString) ?: 0, it.slot,
				)
			}
			val sourceList = SerialDevicesResponse.createSourcesVector(fbb, sources.toIntArray())
			val response = SerialDevicesResponse.createSerialDevicesResponse(fbb, devices, sourceList)
			conn.reply(fbb, DiagnosticMessage.SerialDevicesResponse, response)
		}
	}

	private fun onSmolConsoleRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val req = header.message(SmolConsoleRequest()) as? SmolConsoleRequest ?: return
		val port = req.port()?.uppercase(Locale.ROOT)?.takeIf(consolePort::matches) ?: return
		val session = req.session()
		val action = req.action() ?: return
		if (session == 0L || action !in setOf("open", "send", "close")) return
		val target = ConsoleTarget(port, req.serial()?.uppercase(Locale.ROOT), req.arrival())
		val command = req.command().orEmpty()
		val client = ConsoleClient(conn.connectionId, session, target, { !conn.context.closed }) { state, text ->
			if (!conn.context.closed) {
				val fbb = FlatBufferBuilder(128)
				val response = SmolConsoleResponse.createSmolConsoleResponse(
					fbb, session, fbb.createString(port), fbb.createString(state),
					if (text.isEmpty()) 0 else fbb.createString(text), System.currentTimeMillis().toDouble(),
				)
				conn.reply(fbb, DiagnosticMessage.SmolConsoleResponse, response)
			}
		}
		serialIoScope.launch(consoleIo) {
			val hub = server.serial.consoles
			if (hub == null) client.send("unsupported", "") else hub.control(client, action, command)
		}
	}

	private fun onSmolFirmwareReadRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolFirmwareReadRequest()) as? SmolFirmwareReadRequest ?: return
		val requestId = request.requestId()
		val systemPort = request.systemPort()
		val autoSerial = request.autoSerial()
		val autoArrivedAt = request.autoArrivedAt()
		val enterDfu = request.enterDfu()
		val freshInfo = request.freshInfo()
		val magnetometerEnabled = when (request.magnetometerAction()) {
			SmolMagnetometerAction.READ_ONLY -> null
			SmolMagnetometerAction.ENABLE -> true
			SmolMagnetometerAction.DISABLE -> false
			else -> return sendSmolFirmwareReadResponse(conn, requestId, null)
		}
		TestDebugLog.record(
			"firmware.request", "request_id" to requestId, "port" to systemPort, "serial" to autoSerial,
			"mode" to when {
				magnetometerEnabled != null -> if (magnetometerEnabled) "mag_on" else "mag_off"
				enterDfu -> "dfu"
				freshInfo -> "readback"
				autoSerial != null -> "automatic"
				else -> "manual"
			},
		)
		if (systemPort.isNullOrBlank() || autoSerial?.isBlank() == true) {
			sendSmolFirmwareReadResponse(conn, requestId, null)
			return
		}
		serialIoScope.launch {
			val result = try {
				server.serial.readSmolFirmware(systemPort, autoSerial, autoArrivedAt, enterDfu, freshInfo, magnetometerEnabled)
			} catch (e: Exception) {
				LogManager.warning("[SerialHandler] Unable to read Smol firmware", e)
				null
			} catch (e: LinkageError) {
				LogManager.warning("[SerialHandler] Native serial access is unavailable", e)
				null
			}
			sendSmolFirmwareReadResponse(
				conn, requestId, result?.output, result?.portBusy == true, result?.dfuSent == true,
				result?.magnetometerResult ?: SmolMagnetometerResult.NONE,
			)
		}
	}

	private fun sendSmolFirmwareReadResponse(
		conn: GenericConnection,
		requestId: Long,
		output: String?,
		portBusy: Boolean = false,
		dfuSent: Boolean = false,
		magnetometerResult: Int = SmolMagnetometerResult.NONE,
	) {
		TestDebugLog.record(
			"firmware.response", "request_id" to requestId,
			"status" to when {
				portBusy -> "busy"
				dfuSent -> "dfu_sent"
				magnetometerResult != SmolMagnetometerResult.NONE -> SmolMagnetometerResult.name(magnetometerResult)
				output.isNullOrBlank() -> "no_reply"
				else -> "received"
			},
		)
		val fbb = FlatBufferBuilder(128)
		val text = output?.let(fbb::createString) ?: 0
		val response = SmolFirmwareReadResponse.createSmolFirmwareReadResponse(
			fbb, requestId, text, portBusy, dfuSent, magnetometerResult,
		)
		conn.reply(fbb, DiagnosticMessage.SmolFirmwareReadResponse, response)
	}

	private fun onSmolTrackerNameRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolTrackerNameRequest()) as? SmolTrackerNameRequest ?: return
		val requestId = request.requestId()
		val hardwareId = request.hardwareId()?.uppercase(Locale.ROOT).orEmpty()
		val name = request.name()?.trim()
		val receiver = request.receiver()
		if (!smolHardwareId.matches(hardwareId) || (name != null && name.codePointCount(0, name.length) > MAX_SMOL_NAME_LENGTH)) {
			sendSmolTrackerName(conn, requestId, hardwareId, null, false, receiver)
			return
		}
		server.queueTask {
			if (conn.context.closed) return@queueTask
			val saved = server.deviceName(hardwareId, name, receiver)
			sendSmolTrackerName(conn, requestId, hardwareId, saved, true, receiver)
		}
	}

	private fun sendSmolTrackerName(conn: GenericConnection, requestId: Long, hardwareId: String, name: String?, success: Boolean, receiver: Boolean) {
		val fbb = FlatBufferBuilder(128)
		val hardwareIdOffset = fbb.createString(hardwareId)
		val nameOffset = name?.let(fbb::createString) ?: 0
		val response = SmolTrackerNameResponse.createSmolTrackerNameResponse(fbb, requestId, hardwareIdOffset, nameOffset, success, receiver)
		conn.reply(fbb, DiagnosticMessage.SmolTrackerNameResponse, response)
	}

	private fun onSmolPairRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolPairRequest()) as? SmolPairRequest ?: return
		val id = request.requestId()
		val tracker = pairDevice(request.trackerPort(), request.trackerSerial())
		val receiver = pairDevice(request.receiverPort(), request.receiverSerial())
		TestDebugLog.record(
			"pair.start", "request_id" to id, "port" to tracker?.port, "serial" to tracker?.serial,
			"port_b" to receiver?.port, "serial_b" to receiver?.serial,
		)
		if (tracker == null || receiver == null) {
			sendSmolPairResponse(conn, id, SmolPairStage.CHECKING, SmolPairResult(SmolPairStatus.INVALID_SELECTION))
			return
		}
		serialIoScope.launch {
			var stage = SmolPairStage.CHECKING
			sendSmolPairResponse(conn, id, stage, SmolPairResult(SmolPairStatus.IN_PROGRESS))
			val result = try {
				server.serial.pairSmolTracker(tracker, receiver, id) { nextStage, progress ->
					stage = nextStage
					sendSmolPairResponse(conn, id, stage, progress)
				}
			} catch (e: Exception) {
				LogManager.warning("[SerialHandler] Targeted pairing failed", e)
				SmolPairResult(SmolPairStatus.ERROR)
			} catch (e: LinkageError) {
				LogManager.warning("[SerialHandler] Native serial access is unavailable", e)
				SmolPairResult(SmolPairStatus.UNSUPPORTED)
			}
			if (result.status != SmolPairStatus.SUCCESS || conn.context.closed) {
				sendSmolPairResponse(conn, id, stage, result)
				return@launch
			}
			// Both serial ports are released before we listen for a fresh wireless pose.
			stage = SmolPairStage.WAITING_FOR_POSE
			sendSmolPairResponse(conn, id, stage, result.copy(status = SmolPairStatus.IN_PROGRESS))
			val observation = if (result.trackerAddress != null && result.trackerSlot != null) {
				WirelessPoseMonitor.awaitPose(receiver.serial, result.trackerAddress, result.trackerSlot)
			} else {
				null
			}
			val status = if (observation?.connected == true) SmolPairStatus.CONNECTED else SmolPairStatus.NO_WIRELESS_DATA
			sendSmolPairResponse(conn, id, stage, result.copy(status = status, observation = observation))
		}
	}

	private fun pairDevice(port: String?, serial: String?): SmolPairDevice? =
		if (port.isNullOrBlank() || serial.isNullOrBlank()) null else SmolPairDevice(port, serial)

	private fun sendSmolPairResponse(conn: GenericConnection, id: Long, stage: Int, result: SmolPairResult) {
		TestDebugLog.record(
			"pair.progress", "request_id" to id, "stage" to SmolPairStage.name(stage), "status" to SmolPairStatus.name(result.status),
			"trackerChannel" to result.trackerChannel, "receiverChannel" to result.receiverChannel,
			"slot" to result.trackerSlot, "reports" to result.observation?.trackerReports, "peers" to result.pairedPeers, "activePeers" to result.observation?.peersWithPose,
			"receiverSeen" to result.observation?.receiverSeen, "otherReceiver" to result.observation?.otherReceiverPose,
			"slotConflict" to result.observation?.slotConflict,
		)
		if (conn.context.closed) return
		val fbb = FlatBufferBuilder(128)
		val trackerInfo = result.trackerInfo?.let(fbb::createString) ?: 0
		val receiverAddress = result.receiverAddress?.let(fbb::createString) ?: 0
		val receiverInfo = result.receiverInfo?.takeIf { result.status != SmolPairStatus.IN_PROGRESS }?.let(fbb::createString) ?: 0
		val observation = result.observation
		val response = SmolPairResponse.createSmolPairResponse(
			fbb, id, result.status, stage, trackerInfo, receiverAddress,
			(result.trackerChannel ?: -1).toShort(), (result.receiverChannel ?: -1).toShort(),
			observation?.trackerReports ?: -1, (observation?.peersWithPose ?: -1).toShort(),
			(result.pairedPeers ?: -1).toShort(), observation?.receiverSeen == true,
			observation?.otherReceiverPose == true, observation?.slotConflict == true, receiverInfo,
		)
		conn.reply(fbb, DiagnosticMessage.SmolPairResponse, response)
	}

	private fun onSmolRfTestRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolRfTestRequest()) as? SmolRfTestRequest ?: return
		val id = request.requestId()
		val portA = request.portA()
		val portB = request.portB()
		val mode = when {
			request.guided() && request.threePlacements() -> SmolRfMode.SCREENING
			request.guided() -> SmolRfMode.GUIDED
			request.live() -> SmolRfMode.LIVE
			else -> SmolRfMode.QUICK
		}
		val serialA = request.serialA()
		val serialB = request.serialB()
		val debug = SmolRfDebugLog(id)
		debug.record(
			"test_requested",
			"mode" to mode.name.lowercase(),
			"board_a" to mapOf("port" to portA, "serial" to serialA),
			"board_b" to mapOf("port" to portB, "serial" to serialB),
		)
		fun reject(error: Int) {
			debug.use { it.record("test_finished", "stage" to "FAILED", "error" to SmolRfTestError.name(error)) }
			sendRfTestResponse(conn, id, SmolRfTestStage.FAILED, error = error)
		}
		val portPattern = Regex("^COM[1-9][0-9]*$", RegexOption.IGNORE_CASE)
		if (portA == null || portB == null || !portPattern.matches(portA) || !portPattern.matches(portB) || portA.equals(portB, ignoreCase = true)) {
			reject(SmolRfTestError.INVALID_SELECTION)
			return
		}
		val boardA = SmolRfBoard(portA, serialA)
		val boardB = SmolRfBoard(portB, serialB)
		val run = RfRun(conn.connectionId, id)
		if (!rfRun.compareAndSet(null, run)) {
			reject(SmolRfTestError.BUSY)
			return
		}
		// Start after any earlier serial console close request from the same client.
		server.queueTask {
			serialIoScope.launch {
				var stage = SmolRfTestStage.COMPLETE
				var error = SmolRfTestError.NONE
				var errorPort: String? = null
				var stopReason: String? = null
				val result = try {
					debug.use {
						val result = try {
							debug.record("stage", "stage" to "CHECKING")
							sendRfTestResponse(conn, id, SmolRfTestStage.CHECKING)
							server.serial.runSmolRfTest(boardA, boardB, mode, debug, { run.stopped.get() || conn.context.closed }) { update ->
								val sample = update.result
								debug.record(
									"stage", "stage" to SmolRfTestStage.name(update.stage),
									"guide_step" to update.guideStep.takeIf { it != 0 }, "remaining_ms" to update.remainingMs.takeIf { update.guideStep != 0 },
									"a_to_b" to SmolRfDebugLog.direction(sample?.aToB), "b_to_a" to SmolRfDebugLog.direction(sample?.bToA),
								)
								sendRfTestResponse(
									conn, id, update.stage, sample, guideStep = update.guideStep, guideRemainingMs = update.remainingMs,
									guideSampleAToB = update.guideSampleAToB, guideSampleBToA = update.guideSampleBToA,
								)
							}
						} catch (_: CancellationException) {
							stage = SmolRfTestStage.STOPPED
							stopReason = if (conn.context.closed) "client_disconnected" else "stop_requested"
							null
						} catch (failure: SmolRfFailure) {
							stage = SmolRfTestStage.FAILED
							error = failure.reason
							errorPort = failure.port
							null
						} catch (failure: Exception) {
							LogManager.warning("[SerialHandler] Dual-board RF test failed", failure)
							debug.record("exception", "stack_trace" to failure.stackTraceToString())
							stage = SmolRfTestStage.FAILED
							error = SmolRfTestError.TEST_FAILED
							null
						} catch (failure: LinkageError) {
							LogManager.warning("[SerialHandler] Native serial access is unavailable", failure)
							debug.record("exception", "stack_trace" to failure.stackTraceToString())
							stage = SmolRfTestStage.FAILED
							error = SmolRfTestError.TEST_FAILED
							null
						}
						debug.record(
							"test_finished",
							"stage" to SmolRfTestStage.name(stage), "error" to SmolRfTestError.name(error), "error_port" to errorPort,
							"stop_reason" to stopReason,
							"serial_a" to debug.reportedSerials["A"], "serial_b" to debug.reportedSerials["B"],
							"a_to_b" to SmolRfDebugLog.direction(result?.aToB), "b_to_a" to SmolRfDebugLog.direction(result?.bToA),
						)
						result
					}
				} finally {
					rfRun.compareAndSet(run, null)
				}
				sendRfTestResponse(conn, id, stage, result, error, errorPort)
			}
		}
	}

	private fun onSmolRfTestStopRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolRfTestStopRequest()) as? SmolRfTestStopRequest ?: return
		val run = rfRun.get() ?: return
		if (run.owner == conn.connectionId && run.requestId == request.requestId()) run.stopped.set(true)
	}

	private fun onSmolRfHistoryRequest(conn: GenericConnection, header: DiagnosticFrame) {
		val request = header.message(SmolRfHistoryRequest()) as? SmolRfHistoryRequest ?: return
		val id = request.requestId()
		val removeLog = request.removeLog()
		serialIoScope.launch {
			val history = runCatching {
				val directory = TestDebugLog.logDirectory ?: throw IOException("Log directory unavailable")
				removeLog?.let { SmolRfHistory.archive(directory, it) }
				SmolRfHistory.list(directory)
			}.onFailure { failure -> LogManager.warning("[Dual-board RF] History request failed", failure) }
			val fbb = FlatBufferBuilder(256)
			fun text(value: String?) = value?.let(fbb::createString) ?: 0
			val entries = history.getOrDefault(emptyList()).map { entry ->
				val placements = entry.placements.map { placement ->
					val aToB = readoutDirection(fbb, placement.result.aToB)
					val bToA = readoutDirection(fbb, placement.result.bToA)
					SmolRfHistoryPlacement.createSmolRfHistoryPlacement(
						fbb, placement.step, aToB, bToA, placement.aToBEmptyStreak, placement.bToAEmptyStreak,
					)
				}.toIntArray()
				val placementOffset = if (placements.isEmpty()) 0 else SmolRfHistoryEntry.createPlacementsVector(fbb, placements)
				SmolRfHistoryEntry.createSmolRfHistoryEntry(
					fbb, text(entry.id), text(entry.startedAt), text(entry.mode),
					text(entry.portA), text(entry.serialA), text(entry.portB), text(entry.serialB), entry.stage, placementOffset,
				)
			}.toIntArray()
			val vector = SmolRfHistoryResponse.createEntriesVector(fbb, entries)
			val response = SmolRfHistoryResponse.createSmolRfHistoryResponse(fbb, id, vector, history.isFailure)
			conn.reply(fbb, DiagnosticMessage.SmolRfHistoryResponse, response)
		}
	}

	private fun readoutDirection(fbb: FlatBufferBuilder, value: SmolRfDirection?): Int = value?.let {
		SmolRfTestDirection.createSmolRfTestDirection(fbb, it.sent, it.received, it.rssiDbm ?: 0f, it.rssiDbm != null)
	} ?: 0

	private fun sendRfTestResponse(
		conn: GenericConnection,
		id: Long,
		stage: Int,
		result: SmolRfResult? = null,
		error: Int = SmolRfTestError.NONE,
		errorPort: String? = null,
		guideStep: Int = 0,
		guideRemainingMs: Int = 0,
		guideSampleAToB: SmolRfDirection? = null,
		guideSampleBToA: SmolRfDirection? = null,
	) {
		val fbb = FlatBufferBuilder(128)
		val aToB = readoutDirection(fbb, result?.aToB)
		val bToA = readoutDirection(fbb, result?.bToA)
		val recentAToB = readoutDirection(fbb, guideSampleAToB)
		val recentBToA = readoutDirection(fbb, guideSampleBToA)
		val port = errorPort?.let(fbb::createString) ?: 0
		val response = SmolRfTestResponse.createSmolRfTestResponse(
			fbb, id, stage, aToB, bToA, error, port, guideStep, guideRemainingMs, recentAToB, recentBToA,
		)
		conn.reply(fbb, DiagnosticMessage.SmolRfTestResponse, response)
	}
}
