package dev.slimevr.diagnostics

import dev.slimevr.VRServer
import dev.slimevr.diagnostics.hid.HidBinding
import dev.slimevr.diagnostics.logging.SampleStatus
import dev.slimevr.diagnostics.logging.TestDebugLog
import dev.slimevr.diagnostics.logging.TrackerHealth
import dev.slimevr.diagnostics.logging.TrackerMonitor
import dev.slimevr.diagnostics.logging.TrackerReading
import dev.slimevr.diagnostics.logging.TrackingProfile
import dev.slimevr.tracking.processor.stayaligned.trackers.RestDetector
import dev.slimevr.tracking.trackers.DeviceOrigin
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.TrackerStatusListener
import dev.slimevr.tracking.trackers.udp.TrackerDataType
import java.nio.file.Path
import java.time.Instant

/** Host callbacks and field mapping. The writer only sees immutable readings and completed windows. */
class SlimeTrackerMonitor internal constructor(
	write: (Instant, String, List<Map<String, Any>>) -> Unit,
	private val trackers: () -> List<Tracker>,
) : Runnable, TrackerStatusListener, AutoCloseable {
	companion object {
		fun attach(server: VRServer): SlimeTrackerMonitor {
			val monitor = SlimeTrackerMonitor(TestDebugLog::append) { server.allTrackers }
			TestDebugLog.logDirectory?.resolve("test-debug")?.let(monitor::configure)
			server.addTrackerStatusListener(monitor)
			server.addOnTick(monitor)
			return monitor
		}
	}

	private val monitor = TrackerMonitor(write, ::collect) {
		trackers().forEach { it.diagnosticHealth = null }
	}
	internal val enabled get() = monitor.accepting
	internal fun configure(directory: Path) = monitor.configure(directory)
	internal fun tick(now: Long) = monitor.tick(now)
	override fun run() = tick(System.nanoTime())
	override fun close() = monitor.close()
	fun stopDeepRecording() = monitor.stopDeepRecording()

	private fun eligible(tracker: Tracker): Boolean {
		if (tracker.isInternal || tracker.isComputed || tracker.isHmd) return false
		val origin = tracker.device?.origin
		return origin == DeviceOrigin.HID || origin == DeviceOrigin.UDP
	}

	private fun collect(now: Long): List<TrackerReading> = trackers().mapNotNull { tracker ->
		val status = tracker.status
		if (!status.sendData || !eligible(tracker)) return@mapNotNull null
		tracker.reading(status, window = health(tracker).take(tracker, now))
	}

	private fun health(tracker: Tracker): TrackerHealth = tracker.diagnosticHealth ?: synchronized(tracker) {
		tracker.diagnosticHealth ?: TrackerHealth { event, details ->
			if (enabled) monitor.enqueue(event, tracker.reading(tracker.status), details)
		}.also { tracker.diagnosticHealth = it }
	}

	override fun onTrackerStatusChanged(tracker: Tracker, oldStatus: TrackerStatus, newStatus: TrackerStatus) {
		if (!enabled || oldStatus == newStatus || !eligible(tracker)) return
		monitor.enqueue("tracker.status", tracker.reading(newStatus, oldStatus))
		health(tracker).status(newStatus.sampleStatus())
	}
}

// Explicit mapping forces review when the upstream enum changes, without relying on ordinal values.
internal fun TrackerStatus.sampleStatus(): SampleStatus = when (this) {
	TrackerStatus.OK -> SampleStatus.OK
	TrackerStatus.BUSY -> SampleStatus.BUSY
	TrackerStatus.TIMED_OUT -> SampleStatus.TIMED_OUT
	TrackerStatus.DISCONNECTED -> SampleStatus.DISCONNECTED
	TrackerStatus.OCCLUDED -> SampleStatus.OCCLUDED
	TrackerStatus.ERROR -> SampleStatus.ERROR
}

internal fun TrackerHealth.take(tracker: Tracker, now: Long): TrackerHealth.Window {
	val result = take(tracker.hasRotation && tracker.trackerDataType == TrackerDataType.ROTATION, now)
	// No host getter runs under the HID/UDP accumulator lock.
	if (result.trackPose && result.poses > 0) {
		val alignment = tracker.stayAligned
		result.yawCorrectionDeg = alignment.yawCorrection.toDeg()
		result.stayLocked = alignment.restDetector.state == RestDetector.State.AT_REST
		val errors = alignment.yawErrors
		result.lockedError = errors.lockedError.toL2Norm().toDeg()
		result.centerError = errors.centerError.toL2Norm().toDeg()
		result.neighborError = errors.neighborError.toL2Norm().toDeg()
		if (tracker.trackRotDirection && tracker.filteringHandler.filteringEnabled) {
			result.filterDeltaRad = tracker.filteringHandler.getFilteringImpact()
		}
	}
	result.hid = tracker.device?.origin == DeviceOrigin.HID
	result.runtime = tracker.batteryRemainingRuntime
	return result
}

private fun Tracker.profile() = TrackingProfile(
	mountFix = if (allowMounting) resetsHandler.mountRotFix else null,
	filter = filteringHandler.filterMode.name,
	filterAmount = filteringHandler.filterAmount,
	driftRequested = resetsHandler.driftRequested,
	driftActive = resetsHandler.driftCompensationEnabled,
	driftAllowed = resetsHandler.allowDriftCompensation,
	driftPrediction = resetsHandler.driftPrediction,
	driftAmount = resetsHandler.driftAmount,
	maxResets = resetsHandler.driftMaxResets,
	hideCorrection = stayAligned.hideCorrection,
	stayEnabled = if (VRServer.instanceInitialized) VRServer.instance.configManager.vrConfig.stayAlignedConfig.enabled else null,
)

internal fun Tracker.reading(
	current: TrackerStatus,
	previous: TrackerStatus? = null,
	window: TrackerHealth.Window? = null,
): TrackerReading {
	val source = requireNotNull(device)
	val hid = source as? HidBinding
	return TrackerReading(
		id = id.toLong(),
		status = current.sampleStatus(),
		previous = previous?.sampleStatus(),
		window = window,
		profile = if (window == null) null else profile(),
		trackerNum = trackerNum,
		mode = if (source.origin == DeviceOrigin.UDP) "udp" else hid?.connectionMode ?: "hid",
		hardwareIdentifier = source.hardwareIdentifier,
		sourceSerial = hid?.sourceSerial,
		trackerPosition = trackerPosition?.name,
		mounting = if (allowMounting) resetsHandler.mountingOrientation else null,
		imuType = imuType?.name,
		magStatus = magStatus.name,
		boardType = source.boardType.name,
		mcuType = source.mcuType.name,
		firmwareVersion = source.firmwareVersion,
		firmwareDate = source.firmwareDate,
		hasCompletedRestCalibration = hasCompletedRestCalibration,
		tps = tps,
		signalStrength = signalStrength,
		ping = ping,
		packetsReceived = packetsReceived,
		packetsLost = packetsLost,
		packetLoss = packetLoss,
		batteryLevel = batteryLevel,
		batteryVoltage = batteryVoltage,
		temperature = temperature,
	)
}
