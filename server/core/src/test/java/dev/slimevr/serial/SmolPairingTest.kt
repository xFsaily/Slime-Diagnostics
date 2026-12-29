package dev.slimevr.serial

import dev.slimevr.diagnostics.serial.*
import dev.slimevr.diagnostics.wire.SmolPairStage
import dev.slimevr.diagnostics.wire.SmolPairStatus
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Synthetic tracker 02A1B2C3D4E5 has a fixed legacy CRC byte of BE.
class SmolPairingTest {
	@Test
	fun writesOnlyTheSelectedReceiversCodeAndVerifiesIt() {
		val fixture = Devices()
		val stages = mutableListOf<Int>()
		val result = SmolPairing.pair(fixture::tracker, fixture::receiver) { stage, details ->
			if (stage == SmolPairStage.WRITING) {
				assertEquals(1, details.trackerSlot)
				assertEquals("02A1B2C3D4E5", details.trackerAddress)
				assertTrue(fixture.trackerWrites.isEmpty())
			}
			stages.add(stage)
		}

		assertEquals(SmolPairStatus.SUCCESS, result.status)
		assertEquals("02B101CAFE01", result.receiverAddress)
		assertEquals(listOf("set 02b101cafe0101be", "channel 84"), fixture.trackerWrites)
		assertEquals(84, result.trackerChannel)
		assertEquals(84, result.receiverChannel)
		assertEquals("02A1B2C3D4E5", result.trackerAddress)
		assertEquals(1, result.trackerSlot)
		assertEquals(1, result.pairedPeers)
		assertTrue(result.receiverInfo?.contains("RF Channel: 84") == true)
		assertTrue(result.receiverInfo.endsWith("> list\nStored devices:\n02A1B2C3D4E6\n02A1B2C3D4E5"))
		assertEquals(
			listOf(SmolPairStage.CHECKING_CHANNEL, SmolPairStage.REGISTERING, SmolPairStage.WRITING, SmolPairStage.SYNCING_CHANNEL, SmolPairStage.VERIFYING),
			stages,
		)
	}

	@Test
	fun rejectsACodeForADifferentReceiverWithoutWritingToTheTracker() {
		val fixture = Devices(pairCode = "02B303CAFE0301BE")
		val stages = mutableListOf<Int>()
		val result = SmolPairing.pair(fixture::tracker, fixture::receiver) { stage, _ -> stages.add(stage) }

		assertEquals(SmolPairStatus.RECEIVER_REJECTED, result.status)
		assertTrue(fixture.trackerWrites.isEmpty())
		assertEquals(listOf(SmolPairStage.CHECKING_CHANNEL, SmolPairStage.REGISTERING), stages)
	}

	@Test
	fun reportsUnconfirmedWhenTheTrackerDoesNotSaveThePairing() {
		val fixture = Devices(savePairing = false)
		val result = fixture.pair()

		assertEquals(SmolPairStatus.TRACKER_UNCONFIRMED, result.status)
		assertTrue(result.receiverInfo?.contains("> list\nStored devices:") == true)
		assertTrue(result.trackerInfo?.contains("Receiver address: None") == true)
	}

	@Test
	fun legacyFirmwareNeverCausesAGuessedChannelWrite() {
		for (fixture in listOf(Devices(channel = null), Devices(receiverChannel = null), Devices(channel = 101))) {
			val result = fixture.pair()
			assertEquals(SmolPairStatus.SUCCESS, result.status)
			assertTrue(result.trackerChannel == null || result.receiverChannel == null)
			assertEquals(listOf("set 02b101cafe0101be"), fixture.trackerWrites)
		}
	}

	@Test
	fun checksFirmwareSupportAndRangeBeforeRegistering() {
		for (help in listOf("", "channel <2-80>")) {
			val fixture = Devices(channelHelp = help)
			val result = fixture.pair()
			assertEquals(SmolPairStatus.CHANNEL_UNSUPPORTED, result.status)
			assertEquals(40, result.trackerChannel)
			assertEquals(84, result.receiverChannel)
			assertTrue(!fixture.added && fixture.trackerWrites.isEmpty())
		}
	}

	@Test
	fun repairsOnlyTheChannelOfAnExistingPairAndDoesNotRewriteItOnRetry() {
		val fixture = Devices(channel = 84, receiverChannel = 78, alreadyPaired = true)
		assertEquals(78, fixture.pair().trackerChannel)
		assertEquals(SmolPairStatus.SUCCESS, fixture.pair().status)
		assertEquals(listOf("channel 78"), fixture.trackerWrites)
		assertEquals(0, fixture.addCommands)
	}

	@Test
	fun missingChannelOnAnExistingPairStaysUnknown() {
		val fixture = Devices(channel = null, alreadyPaired = true)
		val result = fixture.pair()
		assertNull(result.trackerChannel)
		assertEquals(1, result.trackerSlot)
		assertTrue(fixture.trackerWrites.isEmpty())
	}

	@Test
	fun verifiesBothChannelsEvenWhenTheyInitiallyMatched() {
		val fixture = Devices(channel = 84, finalReceiverChannel = 78)
		val result = fixture.pair()
		assertEquals(SmolPairStatus.CHANNEL_MISMATCH, result.status)
		assertEquals(78, result.receiverChannel)
		assertEquals(84, result.trackerChannel)
	}

	@Test
	fun detectsIgnoredChannelCommandAndAcceptsZeroAsARealChannel() {
		val fixture = Devices(saveChannel = false)
		assertEquals(SmolPairStatus.CHANNEL_MISMATCH, fixture.pair().status)
		assertEquals(0, Devices(receiverChannel = 0).pair().trackerChannel)
	}

	@Test
	fun identifiesWhichBoardDidNotAnswerWithoutChangingPairing() {
		val devices = Devices()
		val silent: (String, Long) -> String = { _, _ -> "" }
		val tracker = SmolPairing.pair(silent, devices::receiver) { _, _ -> }
		val receiver = SmolPairing.pair(devices::tracker, silent) { _, _ -> }
		assertEquals(SmolPairStatus.TRACKER_NO_REPLY, tracker.status)
		assertEquals(SmolPairStatus.RECEIVER_NO_REPLY, receiver.status)
		assertTrue(devices.trackerWrites.isEmpty())
		assertEquals(0, devices.addCommands)
	}

	internal class Devices(
		private val pairCode: String = "02B101CAFE0101BE",
		private val savePairing: Boolean = true,
		private var channel: Int? = 40,
		private val receiverChannel: Int? = 84,
		private val finalReceiverChannel: Int? = receiverChannel,
		private val channelHelp: String = "channel <0-100>  Set RF channel",
		private val saveChannel: Boolean = true,
		alreadyPaired: Boolean = false,
	) {
		var added = alreadyPaired
		var addCommands = 0
		private var paired = alreadyPaired
		private var receiverReads = 0
		val trackerWrites = mutableListOf<String>()

		fun pair() = SmolPairing.pair(::tracker, ::receiver) { _, _ -> }

		fun tracker(command: String, timeout: Long): String {
			require(timeout > 0)
			return when (command) {
				"info" -> """
					Device address: 02A1B2C3D4E5
					Receiver address: ${if (paired) "02B101CAFE01" else "None"}
					Tracker ID: ${if (paired) "1" else "None"}
					${channel?.let { "RF Channel: $it (custom)" }.orEmpty()}
				""".trimIndent()
				"help" -> "  set <address>  Manually set receiver\n  $channelHelp"
				"set 02b101cafe0101be" -> {
					trackerWrites.add(command)
					paired = savePairing
					"Paired"
				}
				"channel $receiverChannel" -> {
					trackerWrites.add(command)
					if (saveChannel) channel = receiverChannel
					"Channel set"
				}
				else -> error("Unexpected tracker command: $command")
			}
		}

		fun receiver(command: String, timeout: Long): String {
			require(timeout > 0)
			return when (command) {
				"info" -> {
					val rf = if (receiverReads++ == 0) receiverChannel else finalReceiverChannel
					"Device address: 02B101CAFE01" + rf?.let { "\nRF Channel: $it (default)" }.orEmpty()
				}
				"help" -> "  add <address>  Manually add a device\n  pair [count]  Enter pairing mode"
				"list" -> "Stored devices:\n02A1B2C3D4E6" + if (added) "\n02A1B2C3D4E5" else ""
				"add 02a1b2c3d4e5" -> {
					addCommands++
					added = true
					"[00:00:01.000,000] <inf> esb: Pair the device with $pairCode"
				}
				else -> error("Unexpected receiver command: $command")
			}
		}
	}
}
