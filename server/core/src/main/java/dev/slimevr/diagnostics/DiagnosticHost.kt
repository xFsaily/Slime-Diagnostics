package dev.slimevr.diagnostics

import dev.slimevr.VRServer
import dev.slimevr.diagnostics.hid.HidBinding
import dev.slimevr.diagnostics.hid.SourceInfo
import dev.slimevr.diagnostics.hid.sourceInfo
import dev.slimevr.diagnostics.serial.DiagnosticSerial
import dev.slimevr.diagnostics.serial.DiagnosticSerialProvider
import dev.slimevr.diagnostics.serial.PortInfo
import dev.slimevr.diagnostics.serial.PortKind
import dev.slimevr.diagnostics.serial.SerialUsbInfo
import dev.slimevr.serial.SerialPort
import dev.slimevr.tracking.trackers.hid.HIDCommon

/** Host IDs and product masks stay here. Only exact Smol IDs support firmware commands. */
fun SerialPort.diagnosticPort(systemName: String = "", usb: SerialUsbInfo? = null): PortInfo {
	val smol = vendorId == HIDCommon.HID_TRACKER_RECEIVER_VID
	val kind = when {
		smol && productId == HIDCommon.HID_RECEIVER_PID -> PortKind.SMOL_RECEIVER
		smol && productId == HIDCommon.HID_TRACKER_PID -> PortKind.SMOL_TRACKER
		HIDCommon.matchesReceiver(vendorId, productId) -> PortKind.OTHER_RECEIVER
		HIDCommon.matchesTracker(vendorId, productId) -> PortKind.OTHER_TRACKER
		else -> PortKind.SERIAL
	}
	return PortInfo(systemName, portLocation, descriptivePortName, vendorId, productId, kind, usb)
}

// Only the adapter knows the host's configuration layout and live device collection.
internal interface DiagnosticHost {
	val serial: DiagnosticSerial
	fun queueTask(task: Runnable)
	fun sources(): List<SourceInfo>
	fun deviceName(hardwareId: String, name: String?, receiver: Boolean): String?
}

internal class ServerDiagnosticHost(private val server: VRServer) : DiagnosticHost {
	override val serial = (server.serialHandler as? DiagnosticSerialProvider)?.diagnosticSerial
		?: object : DiagnosticSerial {
			override fun ports() = server.serialHandler.knownPorts.use { ports ->
				ports.map { it.diagnosticPort() }.toList()
			}
		}

	override fun queueTask(task: Runnable) = server.queueTask(task)

	// SolarXR 21 exposes device IDs as unsigned bytes.
	override fun sources() = server.deviceManager.devices.mapNotNull {
		(it as? HidBinding)?.sourceInfo((it.id and 0xff).toLong())
	}

	override fun deviceName(hardwareId: String, name: String?, receiver: Boolean): String? {
		val configManager = server.configManager
		val config = configManager.vrConfig
		if (receiver) {
			if (name != null) {
				if (name.isEmpty()) config.smolReceiverNames.remove(hardwareId)
				else config.smolReceiverNames[hardwareId] = name
				configManager.saveConfig()
			}
			return config.smolReceiverNames[hardwareId]
		}
		val trackerName = HIDCommon.trackerConfigKey(hardwareId)
		if (name != null) {
			val customName = name.takeIf(String::isNotEmpty)
			for (tracker in server.allTrackers) {
				if (tracker.device is HidBinding && tracker.name == trackerName && tracker.userEditable) {
					tracker.customName = customName
				}
			}
			config.saveSmolTrackerCustomName(trackerName, customName)
			configManager.saveConfig()
		}
		return config.getTrackers()[trackerName]?.customName
	}
}
