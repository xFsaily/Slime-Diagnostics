package dev.slimevr.desktop.tracking.trackers.hid

import dev.slimevr.VRServer
import dev.slimevr.config.config
import dev.slimevr.diagnostics.SlimeHidAdapter
import dev.slimevr.diagnostics.hid.HidInput
import dev.slimevr.tracking.trackers.Device
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.hid.HIDCommon
import dev.slimevr.tracking.trackers.hid.HIDDevice
import io.eiren.util.logging.LogManager
import org.hid4java.HidDevice
import org.hid4java.HidException
import org.hid4java.HidManager
import org.hid4java.HidServices
import org.hid4java.HidServicesListener
import org.hid4java.HidServicesSpecification
import org.hid4java.event.HidServicesEvent
import org.hid4java.jna.HidApi
import org.hid4java.jna.HidDeviceInfoStructure
import java.util.function.Consumer

/**
 * Handles desktop USB HID dongles and receives tracker data from them.
 */
class DesktopHIDManager(name: String, private val trackersConsumer: Consumer<Tracker>) :
	Thread(name),
	HidServicesListener {
	private val devices: MutableList<HIDDevice> = mutableListOf()
	private val devicesByHID: MutableMap<HidDevice, HidInput<HIDDevice>> = HashMap()
	private val lastDataByHID: MutableMap<HidDevice, Int> = HashMap()
	private val hidServicesSpecification = HidServicesSpecification()
	private var hidServices: HidServices? = null

	init {
		hidServicesSpecification.setAutoStart(false)
		try {
			hidServices = HidManager.getHidServices(hidServicesSpecification)
			hidServices?.addHidServicesListener(this)
			val dataReadThread = Thread(dataReadRunnable)
			dataReadThread.isDaemon = true
			dataReadThread.name = "hid4java data reader"
			dataReadThread.start()
			// We use hid4java but actually do not start the service ever, because it will just enumerate everything and cause problems
			// Do enumeration ourself
			val deviceEnumerateThread = Thread(deviceEnumerateRunnable)
			deviceEnumerateThread.isDaemon = true
			deviceEnumerateThread.name = "hid4java device enumerator"
			deviceEnumerateThread.start()
		} catch (e: HidException) {
			LogManager.severe("Error initializing HID services: ${e.message}", e)
		}
	}

	// Serialize the invalidation with HID reads. An old frame must not be
	// applied to a slot after the receiver has assigned it to another tracker.
	fun onVerifiedSlot(serial: String, slot: Int, address: String) {
		synchronized(devicesByHID) {
			for (input in devicesByHID.values) input.verifiedSlot(serial, slot, address)
		}
	}

	private fun checkConfigureDevice(hidDevice: HidDevice) {
		if (HIDCommon.matchesAny(hidDevice.vendorId, hidDevice.productId)) {
			val serial = hidDevice.serialNumber?.takeIf { it.isNotBlank() }?.uppercase(java.util.Locale.ROOT)
			if (hidDevice.isClosed) {
				if (!hidDevice.open()) {
					LogManager.warning("[TrackerServer] Unable to open device: $serial")
					return
				}
			}
			devicesByHID[hidDevice] = SlimeHidAdapter.attach(
				devices, hidDevice.serialNumber, hidDevice.vendorId, hidDevice.productId, trackersConsumer,
			)
			this.lastDataByHID[hidDevice] = 0 // initialize last data received
			LogManager.info("[TrackerServer] (Probably) Compatible HID device detected: $serial")
		}
	}

	private fun removeDevice(hidDevice: HidDevice) {
		this.devicesByHID[hidDevice]?.let {
			it.close()
			lastDataByHID.remove(hidDevice)
			this.devicesByHID.remove(hidDevice)
			LogManager.info("[TrackerServer] Linked HID device removed: ${hidDevice.serialNumber}")
		}
	}

	@get:Synchronized
	private val dataReadRunnable: Runnable
		get() = Runnable {
			while (true) {
				try {
					sleep(0) // Possible performance impact
				} catch (e: InterruptedException) {
					currentThread().interrupt()
					break
				}
				try {
					dataRead()
				} catch (e: Exception) {
					LogManager.severe("[TrackerServer] HID data read failed: ${e.message}", e)
				}
			}
		}

	@get:Synchronized
	private val deviceEnumerateRunnable: Runnable
		get() = Runnable {
			try {
				sleep(100) // Delayed start
			} catch (e: InterruptedException) {
				currentThread().interrupt()
				return@Runnable
			}
			while (true) {
				try {
					sleep(1000)
				} catch (e: InterruptedException) {
					currentThread().interrupt()
					break
				}
				try {
					deviceEnumerate()
				} catch (e: Exception) {
					LogManager.severe("[TrackerServer] HID device enumerate failed: ${e.message}", e)
				}
			}
		}

	private fun dataRead() {
		synchronized(devicesByHID) {
			var devicesPresent = false
			var devicesDataReceived = false
			for ((hidDevice, input) in devicesByHID) {
				val dataReceived: ByteArray = try {
					hidDevice.readAll(0) // multiples 64 bytes
				} catch (e: NegativeArraySizeException) {
					continue // Skip devices with read error (Maybe disconnected)
				} catch (e: IllegalStateException) {
					continue // Skip devices with open error (Maybe disconnected)
				}
				devicesPresent = true // Even if the device has no data
				if (dataReceived.isNotEmpty()) {
					if (!input.receive(dataReceived)) {
						LogManager.info("[TrackerServer] Malformed HID packet, ignoring")
						continue
					}
					devicesDataReceived = true
					lastDataByHID[hidDevice] = 0
				} else {
					lastDataByHID[hidDevice] = lastDataByHID.getOrDefault(hidDevice, 0) + 1
				}
			}
			if (!devicesPresent) {
				sleep(10) // No hid device, "empty loop" so sleep to save the poor cpu
			} else if (!devicesDataReceived) {
				sleep(1) // read has no timeout, no data also causes an "empty loop"
			}
		}
	}

	private fun deviceEnumerate() {
		val trackersOverHID: Boolean = VRServer.instance.configManager.vrConfig.hidConfig.trackersOverHID
		val hidDeviceList: MutableList<HidDevice> = mutableListOf()
		for (rule in HIDCommon.allProductRules()) {
			var root: HidDeviceInfoStructure? = null
			try {
				root = HidApi.enumerateDevices(rule.vendorId, if (rule.productMask == 0xFFFF) rule.productId else 0)
			} catch (e: Throwable) {
				LogManager.severe("[TrackerServer] Couldn't enumerate HID devices using rule ${String.format("%04x:%04x", rule.vendorId, rule.productId)} & ${String.format("0x%04X", rule.productMask)}", e)
			}
			if (root != null) {
				var hidDeviceInfoStructure: HidDeviceInfoStructure? = root
				do {
					val hidDevice = HidDevice(hidDeviceInfoStructure, null, hidServicesSpecification)
					val isReceiver = HIDCommon.matchesReceiver(hidDevice.vendorId, hidDevice.productId)
					val isTracker = HIDCommon.matchesTracker(hidDevice.vendorId, hidDevice.productId)
					if (isReceiver || (trackersOverHID && isTracker)) {
						hidDeviceList.add(hidDevice)
					}
					hidDeviceInfoStructure = hidDeviceInfoStructure?.next()
				} while (hidDeviceInfoStructure != null)
				HidApi.freeEnumeration(root)
			}
		}
		synchronized(devicesByHID) {
			// Work on devicesByHid and add/remove as necessary
			val removeList: MutableList<HidDevice> = devicesByHID.keys.toMutableList()
			removeList.removeAll(hidDeviceList)
			for (device in removeList) {
				removeDevice(device)
			}
			// Quickly reattaching a device may not be detected, so always try to open existing devices
			for (device in devicesByHID.keys) {
				val lastData = lastDataByHID.getOrDefault(device, 0)
				// a receiver sends keep-alive data at 10 packets/s
				if (lastData > 100) { // try to reopen device if no data was received recently (about >100ms)
					if (lastData < 10000) {
						LogManager.info("[TrackerServer] Reopening device ${device.serialNumber} after no data received")
						lastDataByHID[device] = 10000 // flag once
					} else if (lastData < 20000) {
						LogManager.info("[TrackerServer] Repeatedly reopening device ${device.serialNumber}")
						lastDataByHID[device] = 20000 // flag twice
					}
					device.open()
				}
			}
			hidDeviceList.removeAll(devicesByHID.keys) // addList
			for (device in hidDeviceList) {
				checkConfigureDevice(device)
			}
		}
	}

	override fun run() { // Doesn't seem to run
	}

	fun getDevices(): List<Device> = devices

	// We don't use these
	override fun hidDeviceAttached(event: HidServicesEvent) {
	}

	override fun hidDeviceDetached(event: HidServicesEvent) {
	}

	override fun hidFailure(event: HidServicesEvent) {
	}

	override fun hidDataReceived(p0: HidServicesEvent?) {
	}

	companion object {
		private const val resetSourceName = "TrackerServer"
	}
}
