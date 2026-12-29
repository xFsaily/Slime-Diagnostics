package dev.slimevr.protocol

class ConnectionContext {
	@Volatile
	var closed: Boolean = false
	val dataFeedList: MutableList<DataFeed> = mutableListOf()
	val subscribedTopics: MutableList<Int> = mutableListOf()

	var useSerial: Boolean = false
	var requestedSerialPort: String? = null
	var useProvisioning: Boolean = false
	var useAutoBone: Boolean = false
}
