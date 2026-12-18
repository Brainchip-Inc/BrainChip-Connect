---
title: The demos
description: Keyword spotting, fall detection and anomaly detection on the AkidaTag, and keyword spotting and human detection on a Nicla Vision with a BrainBoard1500.
sidebar:
  order: 4
---

A demo is an application the board reports on the Home tab. **Run
Application** starts it, and **Application Dashboard** on the active card
opens the screen that shows what it is doing.

## Keyword Spotting on the AkidaTag

The AkidaTag listens through its microphone for ten keywords: `down`, `go`,
`left`, `no`, `off`, `on`, `right`, `stop`, `up` and `yes`. It runs the model
on its AKD1500 from power-up whenever a model is stored, whether or not a
phone is connected, and flashes its red LED for about half a second on every
keyword it hears.

The AkidaTag's microphone is quieter than most. Say the word clearly and
close to the board; the result depends on the room.

### The dashboard

![The Keyword Spotting dashboard after a detection](../../../assets/screenshots/keyword-spotting-dashboard.png)

From top to bottom:

- **Detection** shows the last keyword heard, in quotes, the board's
  confidence as a percentage and how long ago it arrived. Before the first
  one it reads **No keyword detected yet**. The board reports a keyword when
  it hears one and nothing in between, so the banner is the latest report,
  and the time under it says how old that report is.
- **Microphone** draws what the board hears, while streaming.
- **Stop Inference** and **Start Inference** stop and start the detector on
  the board. Stopping here also marks the application inactive on the Home
  tab. A stopped detector stays stopped, even after you disconnect, until it
  is started again or the board is restarted.
- **Start Streaming** and **Stop Streaming** turn the microphone waveform on
  and off. Keywords are reported whether or not you are streaming.
- **Edge Learning** teaches the board new keywords. See below.
- **App Controls** are the detector's tuning parameters, read from the board
  when the dashboard opens.

### App Controls

| Parameter | Default | Allowed |
| --- | --- | --- |
| RMS threshold | 550 | 0 or more |
| Debounce time (ms) | 300 | 0 or more |
| Smoothing alpha | 0.70 | 0 to 1 |
| Score threshold | 0.50 | 0 to 1 |
| Chiming threshold | 3 | 1 or more |
| Speech timeout (ms) | 1300 | 0 or more |

The detector only listens for speech once the microphone signal is above the
RMS threshold, smooths each new score with the previous ones, and reports a
keyword once its smoothed score has reached the score threshold for the
chiming threshold's number of consecutive results. After it reports a
keyword, the board ignores the microphone for the debounce time, so one word
cannot be reported twice. Once the signal has crossed the RMS threshold, the
speech timeout is how long it may stay below the threshold before the board
decides no keyword was said, discards what it had heard so far and goes back
to waiting.

Edit a value and tap **Apply**; the board confirms each change, and any it
refuses is listed with the reason. **Reset** restores the defaults on the
board. The board keeps the values across restarts and returns them to the
defaults when its firmware version changes.

### Edge Learning

An AkidaTag can learn up to three new keywords on the device itself, using
the AKD1500's on-chip learning. It needs the model built for edge learning,
`akidatag-kws-edge-learning-model.zip` from the
[latest firmware release](https://github.com/Brainchip-Inc/AkidaTag/releases/latest),
loaded as described in [Load a model](/BrainChip-Connect/user-guide/model-update.html).
With that model loaded, the Keyword Spotting card says **On-Chip learning
supported**. With any other model the switch is greyed out, and the line under
it says to load the edge learning model.

Under the switch, the **Classes** card lists the classes the model can
learn, three for this model. Each shows its label, which is the board's
`cls_12`, `cls_13` or `cls_14` until you give it one, and whether it is
**Learned** or **Empty**.

1. Switch **Edge Learning** on. The board pauses keyword detection, **Start
   Inference** waits, and the card marks the selected class.
2. **Next Class** moves the selection through the classes.
3. **Start Learning**. After a second the board's red LED comes on: say the
   new keyword. Repeat until the board has heard it five times, the LED
   coming on for each. Meanwhile the class shows **Learning now**, and
   **Stop Learning** ends early, keeping what the board has learned. After
   the fifth the board saves the class, the app shows **Completed**, the
   class shows **Learned**, and the board is back in class selection.
4. Switch **Edge Learning** off. The board resumes detection if it was
   running when Edge Learning was switched on; otherwise detection stays
   stopped until you tap **Start Inference**.

Tap the pencil on a class to label it, with up to 16 letters, digits,
spaces, `-` or `_`. Detections of the class then show the label, and leaving
it empty puts the default name back. Labels can be changed with Edge Learning
on or off, and the board keeps them with the learned classes across
restarts.

**Reset All Classes** asks first, then forgets every learned class and puts
every label back to its default. The board can only reset the classes
together.

Each control changes only once the board has confirmed the command. If the
board does not answer, the app says so and leaves the switch as it was.
Learned keywords survive a restart and a firmware update. With AkidaTag
firmware that does not report its edge learning state, the Classes card does
not appear and the buttons work as they did before.

## Fall Detection on the AkidaTag

The AkidaTag can also watch its motion sensor for a fall. Its card,
**Fall Detection**, sits below Keyword Spotting and appears once a fall
detection model is installed with
[Model Update](/BrainChip-Connect/user-guide/model-update.html). The board
keeps both models, and only one of the two demos runs at a time: **Run
Application** on one card stops the other. Fall detection does not start
on its own at power-up, and it stops when the phone disconnects.

### Calibrating

Fall detection needs to know which way is down. Each time it starts, the
board says whether it is calibrated, and if it is not, the app asks you to
calibrate it. Lay the AkidaTag flat on a table, top side up, keep it
still, and tap **Calibrate**. The board takes about three seconds and the
dialog closes when it is done. If the board moved, or was not lying flat
top side up, the dialog says the calibration failed; try again. **Not Now** leaves the board
uncalibrated, and it reports no falls until it is calibrated.

The board keeps its calibration until it restarts. A calibration that fails
clears the one before it, so the board waits for a new one.

### The dashboard

![The Fall Detection dashboard after a fall](../../../assets/screenshots/fall-detection-dashboard.png)

- **Detection** reads **Detecting…** while the board watches for a fall,
  with how long ago the last one was, and **Calibrate the board to start
  detecting** while it waits for a calibration. When the board reports a fall, the banner turns red with
  **Fall detected**, the board's confidence and how long ago it arrived,
  and stays that way for 30 seconds, because the board reports each fall
  once. The same banner shows on the active card.
- **Calibration** shows whether the board is calibrated, and **Calibrate**
  opens the calibration dialog at any time.
- **Stop Inference** and **Start Inference** stop and start fall detection.

The board reports a fall only while the app has started the demo on this
connection. Every fall also appears on the Notifications tab.

## Anomaly Detection on the AkidaTag

The AkidaTag can also listen to a machine, such as a pump, and say when it
sounds unlike its normal running. Its card, **Anomaly Detection**, appears
once an anomaly detection model is installed with
[Model Update](/BrainChip-Connect/user-guide/model-update.html). As with fall
detection, only one demo runs at a time, it does not start on its own at
power-up, and it stops when the phone disconnects.

- **Detection** reads **Listening…** until the first result, about 2 s after
  the start. After that it shows **Normal** or **Anomaly** with the median
  score of the last few windows, as percent of the model's threshold, and the
  score of the last window under it. A median above 100% is an anomaly, and
  the banner turns red. While the machine is quiet it reads **Machine off**, and
  nothing is scored. **Not scoring** means the board could not score the last
  window, so no result is current. The same banner shows on the active card.
- **The map** under the banner shows the model's normal running as dots,
  laid out so the shaded zone around them is everything within the threshold.
  The last window's nearest dots are marked, with a ring around the nearest as
  wide as the window's score: a ring wider than the dot's own circle of the
  zone scored over the threshold. A model built without a map shows
  **No map for this model**.
- **Microphone** shows the sound the board hears, after **Start Streaming**.
- **Stop Inference** and **Start Inference** stop and start anomaly detection.

Anomaly results do not appear on the Notifications tab.

## Nicla Vision with BrainBoard1500

An Arduino Nicla Vision carrying a BrainBoard1500 can run BrainChip's
Bluetooth demo sketch, `examples/BrainChip/NiclaVisionConnect` from the
[BrainBoard1500](https://github.com/Brainchip-Inc/BrainBoard1500)
repository. It advertises as `BrainBoard1500` and works with the same app.
These are the differences from the AkidaTag.

- **Two demos, both sent from the app.** No model is built into the sketch.
  The packages are in the example's `models/` directory: one for keyword
  spotting, and two for human detection, the same model mapped in `AllNps`
  and `HwPr` modes, either of which runs the demo. Send the keyword spotting
  package and one human detection package with
  [Model Update](/BrainChip-Connect/user-guide/model-update.html); each one
  that arrives adds its card to the Home tab. The board decides which demo a
  model belongs to by its input shape: `[49, 10, 1]` is Keyword Spotting and
  `[96, 96, 3]` is Vision Human Detection. A model survives a power cycle, so
  it only has to be sent once. A model must be built for the Akida engine the
  sketch carries, 2.19.3; an AkidaTag model will not load on this board.
- **Starting an application loads its model** into the accelerator, which is
  why the card reads **Starting** until the board confirms. Only one demo
  runs at a time.
- **Vision Human Detection** scores the camera's whole view, squeezed to 96
  by 96, frame after frame, and reports **Person detected** once when someone
  arrives. Nothing is sent when they leave, so the banner shows how long ago
  the last person was seen and the board's LED is the live indicator. The
  dashboard's **Camera** section shows what the model sees, in grayscale,
  while streaming, at about two frames a second. The board scores frames
  several times faster than that, and the preview shows a sample of them to
  fit Bluetooth bandwidth.
- **Not on this board:** Edge Learning and Firmware Update, because the
  sketch offers neither. Everything else works: battery, the application
  list, the microphone waveform and App Controls.

