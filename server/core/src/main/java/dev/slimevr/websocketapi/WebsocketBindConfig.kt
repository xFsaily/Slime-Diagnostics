package dev.slimevr.websocketapi

import java.net.InetSocketAddress

fun websocketListenAddress(): InetSocketAddress {
	val port = Integer.getInteger("slimevr.websocket.port", 21110)
	val host = System.getProperty("slimevr.websocket.bind")
	return if (host == null) InetSocketAddress(port) else InetSocketAddress(host, port)
}
