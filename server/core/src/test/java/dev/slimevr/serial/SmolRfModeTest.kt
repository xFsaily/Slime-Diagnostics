package dev.slimevr.serial

import dev.slimevr.diagnostics.serial.*
import kotlin.test.Test
import kotlin.test.assertEquals

class SmolRfModeTest {
	@Test
	fun screeningAndFullTestKeepOriginalPlacementNumbers() {
		// The UI, grading thresholds and saved results all use one-based pose IDs.
		assertEquals(listOf(2, 5, 6), SmolRfMode.SCREENING.placements)
		assertEquals(listOf(1, 2, 3, 4, 5, 6), SmolRfMode.GUIDED.placements)
	}

	@Test
	fun quickAndLiveDoNotStartGuidedPlacements() {
		assertEquals(emptyList(), SmolRfMode.QUICK.placements)
		assertEquals(emptyList(), SmolRfMode.LIVE.placements)
	}
}
