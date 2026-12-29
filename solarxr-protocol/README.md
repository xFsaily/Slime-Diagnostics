# SolarXR-Protocol
A hardware-agnostic serialization protocol for full body tracking (FBT) in VR. Used by SlimeVR,
but intends to be flexible enough to support *any* type of FBT hardware, including Vive trackers.

## Contributing

This copy is based on [SolarXR 00c38a6](https://github.com/SlimeVR/SolarXR-Protocol/tree/00c38a6dc28070b30850a89c26b17928e56245d4).
The schema and generated bindings match this upstream revision. The
[diagnostics protocol](../diagnostics-protocol/README.md) has its own schema,
transport and bindings. See the [desktop build guide](../docs/development/BUILD-WINDOWS.md).

## License

This software is free and open source! All code in this repository is
dual-licensed under either:

* [MIT License](LICENSE-MIT) (or
  [http://opensource.org/licenses/MIT](http://opensource.org/licenses/MIT))
* [Apache License, Version 2.0](LICENSE-APACHE) (or
  [http://www.apache.org/licenses/LICENSE-2.0](http://www.apache.org/licenses/LICENSE-2.0))

at your option. This means you can select the license you prefer!

Unless you explicitly state otherwise, any contribution intentionally submitted
for inclusion in the work by you, as defined in the Apache-2.0 license, shall be
dual licensed as above, without any additional terms or conditions.

## Flatc

Use [flatc v22.10.26](https://github.com/google/flatbuffers/releases/tag/v22.10.26).
On Windows, run `python tools/build_windows.py protocol` from the server root
for a read-only check, or `python tools/build_windows.py regenerate` to write
changes. Both obtain and verify the compiler automatically.

With Python 3 and your own compiler, run `python generate.py --flatc /path/to/flatc`
in this directory. Add `--write` to update changed files. The shell wrappers
accept `--check` (Bash) and `-Check` (PowerShell) for read-only checks.
The generator stops if any obsolete files need manual review.

The server's CMake project fetches the pinned FlatBuffers headers independently.
For the separate PlatformIO layout in `library.json`, provide the source of
[FlatBuffers 203241e](https://github.com/google/flatbuffers/tree/203241ed3275625c8a25c4a1e7b86e3c0289c488)
at `lib/flatbuffers` if needed. That workflow is outside the desktop build.
