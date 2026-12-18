---
title: How the app talks to the board
description: Discovery, the command channel, detections, and the firmware and model transfers, with pointers to the specifications the boards own.
sidebar:
  order: 3
---

Everything the app does with a board goes over Bluetooth Low Energy through
`src/services/ble/bleManager.ts`. This chapter is the map: what travels on
which characteristic, where the format is specified, and which test pins the
app to it. The formats themselves are owned by the firmware repositories, so
this page points at them rather than repeating them.

:::note[The AkidaTag side]
The AkidaTag firmware is at
[github.com/Brainchip-Inc/AkidaTag](https://github.com/Brainchip-Inc/AkidaTag)
and its documentation at
[brainchip-inc.github.io/AkidaTag](https://brainchip-inc.github.io/AkidaTag/).
The files named below are the authoritative counterparts, read-only from
this repository.
:::

## How a board is recognised

The firmware advertises no service UUID. The only thing in the advertisement
that identifies the hardware is the AKD1500 accelerator id in the twelve
ASCII bytes of manufacturer data: two characters of Bluetooth protocol
version, three of firmware version, then `AKD1500`. A board is offered to the
device list when that id appears anywhere in its manufacturer data and the
board has a name; the name itself is never matched, because it differs
between boards. `akidaAcceleratorAdvertisement.ts` is the matcher, pinned by
`__tests__/akidaAcceleratorAdvertisement.test.ts` for the bytes and
`__tests__/deviceDiscovery.test.ts` for what the scan then offers.

The board's permanent serial is not advertised. It arrives as the last frame
of the device information burst once connected, and nothing before that can
identify a board: the address the phone sees rotates every fifteen minutes.

## The connection and the session

Connecting requests an MTU of 247, discovers all services and registers the
disconnect handler. Then one device session is started, in one place:
`followConnection` in `useBleCommandStore.ts` follows the connected device
in `useBleStore` and is subscribed once from `App.tsx`. Screens read the
session and never start one. The session subscribes to the board's notify
characteristic and sends, in order, the device information, battery and
application list requests, then asks for each application's details as its
entry arrives. `__tests__/deviceSession.test.ts` pins one notification
monitor across connect, disconnect and reconnect, because a second monitor
once repeated every notification.

Anything that leaves the connected board goes through
`BleConnectionHelper.returnToDeviceList`, a navigation reset, never a
`navigate` to the device list.

## The command channel

Commands and replies use a Nordic UART style service.

| Purpose | Service | Characteristic |
| --- | --- | --- |
| Commands from the phone, written without response | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` | `6e400002-…` |
| Replies, detections, audio and camera frames, by notification | same | `6e400003-…` |

Every command is one text frame, `0,0,<length>,<opcode>[:<payload>]\r`,
built by `buildCommand.tsx` from the opcodes in `bleCommands.ts`. Replies are
`<frameType>,<sequence>,<length>,<opcode>:<data>`, where frame type 0 is a
single frame and 1, 2 and 3 are the start, middle and end of a multi-frame
message whose data parts are joined. An acknowledgement is the opcode with
the data `170`. `bleParser.ts` turns all of this into typed responses.

| Opcode | Sent when | Reply |
| --- | --- | --- |
| 0, battery | at session start | `<percent>,<state>` |
| 1, device information | at session start, and by the firmware update to re-identify the board | vendor, model, firmware, hardware and serial, one frame each |
| 2, application list | at session start, and after a model update | one message per application: `<name>,<description>,<size in KB>,<id>`; older firmware leaves out the id |
| 4, configuration | from the keyword spotting App Controls | `GET`, `<id>:<value>` and `RESET` forms |
| 5, application details | after each application list entry, and on More Information, with the application id | model name, input shape, class count, keywords, `1` when the model learns on the chip, and the application id, which says which card the reply is for |
| 7, reset | from Factory Reset | acknowledgement, then the board restarts |
| 8, start | Run Application and Start Inference, with the application id | acknowledgement, or `ERR:<reason>` for a start the board refuses: `no_model` or `failed`; a fall detection start is followed by a calibration state, as for opcode 16 |
| 9, stream start | Start Streaming, after asking Android for high connection priority | audio or camera frames follow |
| 10, stop | Stop Application and Stop Inference | acknowledgement |
| 11, stream stop | Stop Streaming, after asking Android for balanced connection priority | acknowledgement |
| 15, keyword spotting state | `GET` at session start, when the keyword dashboard opens and after every model update; `LABEL:<index>:<label>` from the label dialog | a state report; for a label, `LABEL:<index>:OK` or `LABEL:<index>:ERR:<reason>` and then a state report |
| 16, IMU calibration | from the fall detection calibration dialog | after about 2.5 s, `1` when calibrated or `0` when it failed |
| 17, anomaly result | never sent; the board sends it every 2 s while anomaly detection runs | `O,-,-,-` while the machine is off, `E,-,-,-` for a window the board could not score, otherwise `<N or A>,<median score>,<window score>,<nearest rows>`: normal or anomaly, the scores as percent of the model's threshold, capped at 999, and the nearest stored rows, which the app marks on the map |
| 18, anomaly map | `18` on the first result frame after a start while the app has no map, at most every 3 s | a multi-frame reply joined into `<points>,<median windows>;<hex>`: one point per stored row, 8 hex characters each, int16 x then y, little-endian, in 1/1024 of the threshold. `0,0;` when the board has no map |

A detection is a message with the start opcode whose data is not an
acknowledgement or a refusal: `8:<label>,<confidence>`. Binary frames start with the byte
`0x42` and carry either microphone samples, command `0x0C`, or a camera
preview chunk, command `0x0D`. The AkidaTag side of all this is
`src/core/interface/ble_services/ble_initialization.c` in the AkidaTag
repository: `adv_manufacturer_data[]` for the advertisement and
`send_device_info_response()` for the frame order.

## The camera preview

Human detection preview frames arrive in chunks on the same notify
characteristic. The layout is specified under "The camera preview frame" in
`examples/BrainChip/NiclaVisionConnect/README.md` of the
[BrainBoard1500](https://github.com/Brainchip-Inc/BrainBoard1500)
repository. `cameraPreview.ts` is the app's half of the chunk layout and
reassembly, and `src/services/image/grayscalePng.ts` turns a whole image
into a PNG data URI, because React Native cannot draw raw pixels.
`__tests__/cameraPreview.test.ts` pins the layout byte by byte and
`__tests__/grayscalePng.test.ts` checks the PNG against Node's own zlib.

The preview is a sample of the frames on purpose: Bluetooth carries far fewer
images a second than the board scores, so the board sends one whole image at
a time and does not queue the frames it scores meanwhile. A chunk can still go
missing on the way, so an image overtaken before it is whole is discarded.
Detections share the characteristic with the chunks, so the chunk handler does
one small copy per notification and encodes only once per whole image;
anything heavier there shows up as a lagging detection.

## The firmware update

Firmware goes over MCUmgr's SMP protocol to the board's MCUboot bootloader,
on service `8d53dc1d-1db7-4cd3-868b-8a527460aa84`, characteristic
`da2e7828-fbce-4e01-ae9e-261174997c48`, with messages encoded by `cbor-x`.
The app requests an MTU of 498, uploads the image in chunks, marks the new
image for installation, resets the board and then looks for it again,
identifying it by the serial reported before the update and comparing the
running image's hash with the one it staged. `mcubootImage.ts` reads the
image header for its version and signing key fingerprint before anything is
sent, pinned by `__tests__/mcubootImage.test.ts`, and
`firmwareUpdateAnnouncement.ts` is the one place each ending is put into
words, pinned by `__tests__/firmwareUpdateAnnouncement.test.ts` and
`__tests__/firmwareUpdateOutcome.test.ts`.

## The model transfer

The transfer is specified in `docs/ble-model-transfer.md` in the AkidaTag
repository, and that page is the contract: both sides are built from it and
neither may change shape without it. The app's half is
`modelTransferProtocol.ts` for the wire format and `sendModelZip` in
`bleManager.ts` for the session, on service
`f000aa00-0451-4000-b000-000000000000`.

Three things about it are deliberate:

- **No block size, buffer size or file size is written down in this
  repository.** The board names the size it takes bytes in, in every status
  notification, and the app paces itself by that.
- **The board reports twice, and the two mean different things.** `DONE` is
  the file stored and verified; `READY`, seconds later, is the model
  programmed into the Akida chip and proven to infer. Only `READY` is an
  update that worked, and `ERR_PROGRAM` is a stored model this board will not
  run. A board that drops the link instead, or restarts, never answers, so
  the update ends as soon as the link goes rather than waiting out its
  timeouts. `ModelUpdateOutcome` keeps these apart and
  `describeModelUpdateEnding` is the only place they are put into words.
- **The metadata characteristics and the CRC header move together.** When
  the board's model description gains a field, the app must both extend the
  CRC header in `computeCombinedCRC32` and write the new characteristic
  before the transfer starts; getting only one half right fails the
  integrity check on the board or loads a model with zeroed metadata.

Three tests pin the app to the firmware: `__tests__/bleModelInfoCrc.test.ts`
fixes the header layout to an exact CRC, `__tests__/modelTransferProtocol.test.ts`
fixes the frame layouts, and `__tests__/bleModelTransfer.test.ts` replays
whole transfers against a fake peripheral that enforces the offset, block
boundary and block size rules. A protocol bump on the firmware side means
updating all three deliberately. The working reference sender is
`source/utils/send_model_via_ble.py` in the AkidaTag repository, and the
receiver is `source/core/interface/ble_services/file_transfer.c`.

## Edge learning

The four command codes in `src/types/edgeLearning.ts` are single bytes
written with response to characteristic
`f000bb10-0111-9000-c000-000000000000` on service `f000bb11-…`. They are not
instructions: the AkidaTag firmware feeds each one into the same state
machine as a press of a button. Code 0 turns edge learning on or off, and the
board stops inference for it and restarts it afterwards only if it was
running before. Codes 1 and 3 start learning the selected class and move to
the next one, and either ends a learning session early. Code 2 resets every
class and label at once, since the AKD1500's learning memory is one block.
A command that does not apply is ignored, so the write response, bounded by
`EDGE_COMMAND_TIMEOUT_MS`, only means the board received it. The board
notifies `0xA6` on `f000bb12-…` when learning starts and `0xA7` when it
completes.

What happened is in the state report, opcode 15, which the board sends when
asked and whenever anything in it changes. Its joined data is
`<inference>,<edge>,<selected>,<count>,` and then `<index>,<learned>,<label>,`
for each class: inference is 1 while it runs, edge is 0 off, 1 choosing a
class and 2 learning it, and count is 0 for a model that cannot learn.
`kwsState.ts` parses it, and the session mirrors it: once a board has sent
one, its reports alone say whether inference runs and whether the keyword
spotting card reads Active, the Start and Stop Inference button waits while
edge learning is on, and the dashboard lists the classes with their labels.
A label is up to 16 letters, digits, spaces, `-` and `_`, without a space at
either end, checked before it is sent; a detection of a learned class arrives
with its label. Firmware without the report never sends one, and the app then
follows the commands the board acknowledged, as before.

`__tests__/kwsStateReport.test.ts` pins the report and label frames,
`__tests__/edgeLearningControls.test.tsx` the controls and the inference
button, and `__tests__/edgeLearningClasses.test.tsx` the class list, the
label dialog and the reset. The switch is live only when the application
details say the model learns on the chip, which
`__tests__/edgeLearningSupport.test.tsx` pins; firmware that predates that
field reads as a model that does not.

## Two things that bite

Both cost a working transfer rather than failing loudly.

- **The MTU asked for while connecting does not stick.** A link left at the
  23-byte minimum still works and is fifteen times slower, which reads as a
  slow board rather than a bug. Both update paths call `requestLargeMtu` of
  their own accord immediately before sending.
- **A slice of a `Buffer` is not a `Buffer`.** React Native's polyfill
  returns a bare `Uint8Array` from `subarray`, so `copy`, `readUInt32LE` and
  the rest are undefined on it, while Node's Buffer in Jest returns a real
  Buffer and notices nothing. Anything handling chunks takes `Uint8Array` and
  sticks to methods both have.
