# MIDI Song Select

An Obsidian plugin that allows you to select and open songs based on incoming MIDI messages, particularly MIDI sysex program change commands.

## Features

- **MIDI Input Listening**: Listen for MIDI program change and sysex messages
- **Song Mapping**: Map MIDI program numbers to Obsidian notes
- **Auto-Open Notes**: Automatically opens the corresponding note when a MIDI message is received
- **Device Selection**: Choose which MIDI input device to listen to
- **Toggle Control**: Enable/disable MIDI listening with commands

## Usage

1. Open the plugin settings
2. Enable MIDI input
3. Select your MIDI device
4. Map MIDI program numbers to note file paths
5. Send MIDI program change messages from your device - the corresponding note will automatically open

## MIDI Message Support

### Program Change
Standard MIDI program change messages (0xC0-0xCF) are supported.

### System Exclusive (SysEx)
The plugin handles Yamaha-format sysex messages with the format:
```
F0 43 12 <program> F7
```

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
3. Configure MIDI device and song mappings

## Requirements

- Modern browser/Obsidian version with Web MIDI API support
- MIDI input device

## License

MIT
