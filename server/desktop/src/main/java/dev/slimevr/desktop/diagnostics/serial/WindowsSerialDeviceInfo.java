package dev.slimevr.desktop.diagnostics.serial;

import com.sun.jna.Memory;
import com.sun.jna.Native;
import com.sun.jna.Pointer;
import com.sun.jna.Structure;
import com.sun.jna.platform.win32.Advapi32;
import com.sun.jna.platform.win32.Advapi32Util;
import com.sun.jna.platform.win32.Guid.GUID;
import com.sun.jna.platform.win32.SetupApi;
import com.sun.jna.platform.win32.Win32Exception;
import com.sun.jna.platform.win32.WinBase;
import com.sun.jna.platform.win32.WinError;
import com.sun.jna.platform.win32.WinNT;
import com.sun.jna.platform.win32.WinReg.HKEY;
import com.sun.jna.ptr.IntByReference;
import com.sun.jna.win32.W32APIOptions;
import dev.slimevr.diagnostics.serial.SerialUsbInfo;

import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Reads properties of present Windows serial devices without taking a COM handle. */
public final class WindowsSerialDeviceInfo {

	private static final GUID PORTS_CLASS = new GUID("{4d36e978-e325-11ce-bfc1-08002be10318}");
	private static final int DEVPROP_TYPE_UINT32 = 0x07;
	private static final int DEVPROP_TYPE_GUID = 0x0D;
	private static final int DEVPROP_TYPE_FILETIME = 0x10;
	private static final int DEVPROP_TYPE_STRING = 0x12;
	private static final int DEVPROP_TYPE_STRING_LIST = 0x2012;
	private static final long FILETIME_EPOCH_OFFSET_MS = 11644473600000L;
	private static final String DEVICE = "a45c254e-df1c-4efd-8020-67d146a850e0";
	private static final String RELATIONS = "4340a6c5-93fa-4706-972c-7b648008a5a7";
	private static final String DRIVER = "a8b865dd-2e3d-4094-ad97-e593a70c75d6";
	private static final String TIMESTAMPS = "83da6326-97a6-4088-9453-a1923f573b29";

	private static final DevicePropertyKey PRODUCT_NAME = new DevicePropertyKey("540b947e-8b40-45bc-a8a2-6a0b894cbda2", 4);
	private static final DevicePropertyKey PARENT = new DevicePropertyKey("4340a6c5-93fa-4706-972c-7b648008a5a7", 8);
	private static final DevicePropertyKey PROBLEM_CODE = new DevicePropertyKey("4340a6c5-93fa-4706-972c-7b648008a5a7", 3);
	private static final DevicePropertyKey LAST_ARRIVAL = new DevicePropertyKey("83da6326-97a6-4088-9453-a1923f573b29", 102);
	private static final DevicePropertyKey HARDWARE_IDS = new DevicePropertyKey("a45c254e-df1c-4efd-8020-67d146a850e0", 3);
	private static final DevicePropertyKey DRIVER_SERVICE = new DevicePropertyKey("a45c254e-df1c-4efd-8020-67d146a850e0", 6);
	private static final DevicePropertyKey INSTANCE_ID = new DevicePropertyKey("78c34fc8-104a-4aca-9ea4-524d52996e57", 256);
	private static final List<NamedProperty> WINDOWS_PROPERTIES = List.of(
		new NamedProperty("device-description", DEVICE, 2, DEVPROP_TYPE_STRING),
		new NamedProperty("hardware-ids", DEVICE, 3, DEVPROP_TYPE_STRING_LIST),
		new NamedProperty("compatible-ids", DEVICE, 4, DEVPROP_TYPE_STRING_LIST),
		new NamedProperty("device-class", DEVICE, 9, DEVPROP_TYPE_STRING),
		new NamedProperty("class-id", DEVICE, 10, DEVPROP_TYPE_GUID),
		new NamedProperty("windows-manufacturer", DEVICE, 13, DEVPROP_TYPE_STRING),
		new NamedProperty("location-info", DEVICE, 15, DEVPROP_TYPE_STRING),
		new NamedProperty("location-paths", DEVICE, 37, DEVPROP_TYPE_STRING_LIST),
		new NamedProperty("bus-type", DEVICE, 21, DEVPROP_TYPE_GUID),
		new NamedProperty("bus-address", DEVICE, 30, DEVPROP_TYPE_UINT32),
		new NamedProperty("capabilities", DEVICE, 17, DEVPROP_TYPE_UINT32),
		new NamedProperty("device-status-flags", RELATIONS, 2, DEVPROP_TYPE_UINT32),
		new NamedProperty("sibling-interfaces", RELATIONS, 10, DEVPROP_TYPE_STRING_LIST),
		new NamedProperty("container-id", "8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c", 2, DEVPROP_TYPE_GUID),
		new NamedProperty("driver-provider", DRIVER, 9, DEVPROP_TYPE_STRING),
		new NamedProperty("driver-version", DRIVER, 3, DEVPROP_TYPE_STRING),
		new NamedProperty("driver-description", DRIVER, 4, DEVPROP_TYPE_STRING),
		new NamedProperty("driver-inf", DRIVER, 5, DEVPROP_TYPE_STRING),
		new NamedProperty("driver-date", DRIVER, 2, DEVPROP_TYPE_FILETIME),
		new NamedProperty("installed-at", TIMESTAMPS, 100, DEVPROP_TYPE_FILETIME),
		new NamedProperty("first-installed-at", TIMESTAMPS, 101, DEVPROP_TYPE_FILETIME),
		new NamedProperty("removed-at", TIMESTAMPS, 103, DEVPROP_TYPE_FILETIME)
	);

	private static final Pattern USB_REVISION = Pattern.compile("(?i)&REV_([0-9A-F]{4})\\b");
	private static final Pattern USB_SERIAL = Pattern.compile("(?i)^USB\\\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}\\\\([^\\\\&]{4,})$");

	private WindowsSerialDeviceInfo() {}

	/** Returns null if Windows could not enumerate the ports, or an empty map if none are present. */
	public static Map<String, SerialUsbInfo> readPresent(Set<String> portNames) {
		try {
			var api = DeviceProperties.INSTANCE;
			var set = api.SetupDiGetClassDevs(PORTS_CLASS, null, null, SetupApi.DIGCF_PRESENT);
			if (set == null || WinBase.INVALID_HANDLE_VALUE.equals(set)) {
				return null;
			}

			try {
				Map<String, SerialUsbInfo> infos = new HashMap<>();
				var device = new SetupApi.SP_DEVINFO_DATA();
				for (int index = 0; ; index++) {
					if (!api.SetupDiEnumDeviceInfo(set, index, device)) {
						return Native.getLastError() == WinError.ERROR_NO_MORE_ITEMS ? infos : null;
					}
					String name = readPortName(api, set, device);
					if (name == null || !portNames.contains(name)) {
						continue;
					}
					String instance = readString(api, set, device, INSTANCE_ID, DEVPROP_TYPE_STRING);
					String parent = readString(api, set, device, PARENT, DEVPROP_TYPE_STRING);
					String serial = serialNumber(instance, parent);
					Map<String, String> properties = new LinkedHashMap<>();
					if (instance != null) properties.put("instance-id", instance);
					if (parent != null) properties.put("parent-id", parent);
					for (var property : WINDOWS_PROPERTIES) {
						String value = readNamedProperty(api, set, device, property);
						if (value != null) properties.put(property.name(), value);
					}
					infos.put(name, new SerialUsbInfo(
						readString(api, set, device, PRODUCT_NAME, DEVPROP_TYPE_STRING),
						serial != null ? serial.substring(serial.length() - 4) : null,
						readArrival(api, set, device),
						readProblemCode(api, set, device),
						revision(readString(api, set, device, HARDWARE_IDS, DEVPROP_TYPE_STRING_LIST)),
						readString(api, set, device, DRIVER_SERVICE, DEVPROP_TYPE_STRING),
						serial,
						properties
					));
					if (infos.size() == portNames.size()) {
						break;
					}
				}
				return infos;
			} finally {
				api.SetupDiDestroyDeviceInfoList(set);
			}
		} catch (LinkageError | Win32Exception ignored) {
			return null;
		}
	}

	private static String readPortName(DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device) {
		HKEY key = api.SetupDiOpenDevRegKey(
			set, device, SetupApi.DICS_FLAG_GLOBAL, 0, SetupApi.DIREG_DEV, WinNT.KEY_QUERY_VALUE
		);
		if (key == null || WinBase.INVALID_HANDLE_VALUE.getPointer().equals(key.getPointer())) {
			return null;
		}
		try {
			return Advapi32Util.registryGetStringValue(key, "PortName").toUpperCase(Locale.ROOT);
		} catch (Win32Exception ignored) {
			return null;
		} finally {
			Advapi32.INSTANCE.RegCloseKey(key);
		}
	}

	private static String readArrival(DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device) {
		try (Memory value = readProperty(api, set, device, LAST_ARRIVAL, DEVPROP_TYPE_FILETIME)) {
			if (value == null || value.size() < Long.BYTES) {
				return null;
			}
			return filetime(value);
		}
	}

	private static int readProblemCode(DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device) {
		try (Memory value = readProperty(api, set, device, PROBLEM_CODE, DEVPROP_TYPE_UINT32)) {
			return value != null && value.size() >= Integer.BYTES ? value.getInt(0) : -1;
		}
	}

	private static String readNamedProperty(
		DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device, NamedProperty property
	) {
		try (Memory value = readProperty(api, set, device, property.key(), property.type())) {
			if (value == null) return null;
			String text = switch (property.type()) {
				case DEVPROP_TYPE_STRING -> value.getWideString(0).trim();
				case DEVPROP_TYPE_STRING_LIST -> new String(value.getCharArray(0, (int) (value.size() / Native.WCHAR_SIZE)))
					.replace('\0', '\n').stripTrailing();
				case DEVPROP_TYPE_GUID -> new GUID(value).toGuidString();
				case DEVPROP_TYPE_FILETIME -> filetime(value);
				case DEVPROP_TYPE_UINT32 -> Integer.toUnsignedString(value.getInt(0));
				default -> null;
			};
			return text != null && !text.isEmpty() ? text : null;
		}
	}

	private static String filetime(Memory value) {
		long millis = value.getLong(0) / 10000L - FILETIME_EPOCH_OFFSET_MS;
		return millis > 0 ? Instant.ofEpochMilli(millis).toString() : null;
	}

	private static String readString(
		DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device, DevicePropertyKey key, int type
	) {
		try (Memory value = readProperty(api, set, device, key, type)) {
			if (value == null) {
				return null;
			}
			String text = value.getWideString(0).trim();
			return text.isEmpty() ? null : text;
		}
	}

	private static Memory readProperty(
		DeviceProperties api, WinNT.HANDLE set, SetupApi.SP_DEVINFO_DATA device, DevicePropertyKey key, int expectedType
	) {
		var size = new IntByReference();
		var type = new IntByReference();
		api.SetupDiGetDevicePropertyW(set, device, key, type, null, 0, size, 0);
		int bytes = size.getValue();
		if (bytes <= 0 || bytes > 65536) {
			return null;
		}
		Memory value = new Memory(bytes);
		if (api.SetupDiGetDevicePropertyW(set, device, key, type, value, bytes, size, 0) && type.getValue() == expectedType) {
			return value;
		}
		value.close();
		return null;
	}

	private static String serialNumber(String instance, String parent) {
		if (instance == null) return null;
		var direct = USB_SERIAL.matcher(instance);
		if (direct.matches()) return direct.group(1);
		int interfaceIndex = instance.toUpperCase(Locale.ROOT).indexOf("&MI_");
		if (parent == null || interfaceIndex < 0 || !parent.regionMatches(true, 0, instance, 0, interfaceIndex)) {
			return null;
		}
		var composite = USB_SERIAL.matcher(parent);
		return composite.matches() ? composite.group(1) : null;
	}

	private static String revision(String hardwareId) {
		if (hardwareId == null) {
			return null;
		}
		var match = USB_REVISION.matcher(hardwareId);
		return match.find() ? match.group(1).toUpperCase(Locale.ROOT) : null;
	}

	private record NamedProperty(String name, DevicePropertyKey key, int type) {
		NamedProperty(String name, String guid, int propertyId, int type) {
			this(name, new DevicePropertyKey(guid, propertyId), type);
		}
	}

	@Structure.FieldOrder({"guid", "propertyId"})
	public static class DevicePropertyKey extends Structure {
		public GUID guid;
		public int propertyId;

		public DevicePropertyKey() {
			this.guid = new GUID();
		}

		public DevicePropertyKey(String guid, int propertyId) {
			this.guid = new GUID("{" + guid + "}");
			this.propertyId = propertyId;
		}
	}

	public interface DeviceProperties extends SetupApi {
		DeviceProperties INSTANCE = Native.load("setupapi", DeviceProperties.class, W32APIOptions.UNICODE_OPTIONS);

		boolean SetupDiGetDevicePropertyW(
			WinNT.HANDLE set, SP_DEVINFO_DATA device, DevicePropertyKey key, IntByReference type,
			Pointer buffer, int bufferSize, IntByReference requiredSize, int flags
		);
	}
}
