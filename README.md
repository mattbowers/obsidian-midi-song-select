# MIDI Song Select

An Obsidian plugin that opens notes from incoming MIDI SysEx song-title messages and sends the current note title back out over MIDI when you open a note.

## Features

- **MIDI Input Listening**: Listen for incoming MIDI SysEx song title messages
- **Auto-Open Notes**: Open the best matching Obsidian note for the received song title
- **Outgoing Song Title SysEx**: Send the currently opened note title as uppercase ASCII in a SysEx payload
- **Device Selection**: Choose both the MIDI input device to listen to and the MIDI output device to send to
- **Toggle Control**: Enable or disable MIDI input listening with commands

## Usage

1. Open the plugin settings.
2. Enable MIDI input if you want Obsidian to react to incoming MIDI song-title SysEx.
3. Select the MIDI input device to listen to.
4. Select the MIDI output device that should receive note-title SysEx when notes open.
5. Open a note in Obsidian to send `F0 <UPPERCASE ASCII TITLE> F7`, or send the same format into Obsidian to open a note.

## MIDI Message Support

### System Exclusive (SysEx)

Incoming and outgoing song-title messages use this format:

```text
F0 <song title bytes> F7
```

The payload bytes are interpreted as a song title. Outgoing titles are uppercased and ASCII encoded; unsupported characters are replaced with `?`.

## Development

### Install Dependencies
```bash
npm install
```

### Build
```bash
npm run build
```

### Development Build (with watch)
```bash
npm run dev
```

### Run Tests
```bash
npm test
```

## Installation

1. Copy the built files to your Obsidian vault's `.obsidian/plugins/obsidian-midi-song-select/` directory
2. Enable the plugin in Obsidian's community plugins settings
3. Configure the MIDI input and output devices

## Requirements

- Modern browser/Obsidian version with Web MIDI API support
- MIDI input device
- MIDI output device

## License

MIT
