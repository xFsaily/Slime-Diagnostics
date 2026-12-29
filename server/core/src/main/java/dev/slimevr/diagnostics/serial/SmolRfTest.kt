package dev.slimevr.diagnostics.serial

data class SmolRfBoard(val port: String, val serial: String?)
data class SmolRfDirection(val sent: Int, val received: Int, val rssiDbm: Float?)
data class SmolRfResult(val aToB: SmolRfDirection, val bToA: SmolRfDirection)

enum class SmolRfMode(val placements: List<Int> = emptyList()) {
	QUICK,
	LIVE,
	GUIDED((1..6).toList()),
	SCREENING(listOf(2, 5, 6)),
}

data class SmolRfUpdate(
	val stage: Int,
	val result: SmolRfResult? = null,
	val guideStep: Int = 0,
	val remainingMs: Int = 0,
	val guideSampleAToB: SmolRfDirection? = null,
	val guideSampleBToA: SmolRfDirection? = null,
)

class SmolRfFailure(val reason: Int, val port: String? = null) : Exception()
