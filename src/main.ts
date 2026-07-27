import { App, Plugin, PluginSettingTab, Setting } from 'obsidian';

interface MidiSongSelectSettings {
	enabled: boolean;
	midiDeviceId: string;
	songMappings: Record<number, string>; // Maps program number to note file path
}

const DEFAULT_SETTINGS: MidiSongSelectSettings = {
	enabled: false,
	midiDeviceId: '',
	songMappings: {}
};

export default class MidiSongSelectPlugin extends Plugin {
	settings: MidiSongSelectSettings;
	midiAccess: MIDIAccess | null = null;
	midiInput: MIDIInput | null = null;

	async onload() {
		await this.loadSettings();

		this.addSettingTab(new MidiSongSelectSettingTab(this.app, this));

		this.addCommand({
			id: 'midi-song-select-enable',
			name: 'Enable MIDI Song Select',
			callback: () => this.enableMidiInput()
		});

		this.addCommand({
			id: 'midi-song-select-disable',
			name: 'Disable MIDI Song Select',
			callback: () => this.disableMidiInput()
		});

		// Load MIDI on startup if enabled
		if (this.settings.enabled) {
			this.enableMidiInput();
		}
	}

	onunload() {
		this.disableMidiInput();
	}

	async enableMidiInput() {
		try {
			if (!navigator.requestMIDIAccess) {
				console.error('Web MIDI API not supported in this browser');
				return;
			}

			this.midiAccess = await navigator.requestMIDIAccess();
			const inputs: MIDIInput[] = [];
			
			// MIDIInputMap is iterable
			for (const input of this.midiAccess.inputs as any) {
				inputs.push(input[1]);
			}

			// Get the configured device or the first available input
			let selectedInput: MIDIInput | undefined;
			
			for (const input of inputs) {
				if (this.settings.midiDeviceId === input.id) {
					selectedInput = input;
					break;
				}
			}

			// If no configured device found, use first available
			if (!selectedInput) {
				if (inputs.length > 0) {
					selectedInput = inputs[0];
					this.settings.midiDeviceId = selectedInput.id;
					await this.saveSettings();
				}
			}

			if (selectedInput) {
				this.midiInput = selectedInput;
				this.midiInput.onmidimessage = (message: MIDIMessageEvent) => this.handleMidiMessage(message);
				console.log(`MIDI input enabled: ${selectedInput.name}`);
			} else {
				console.error('No MIDI input devices found');
			}
		} catch (error) {
			console.error('Failed to enable MIDI input:', error);
		}
	}

	disableMidiInput() {
		if (this.midiInput) {
			this.midiInput.onmidimessage = null;
			this.midiInput = null;
			console.log('MIDI input disabled');
		}
	}

	private handleMidiMessage(message: MIDIMessageEvent) {
		const [status, data1] = message.data;

		// Program Change (0xC0 - 0xCF)
		if ((status & 0xF0) === 0xC0) {
			const program = data1;
			this.handleProgramChange(program);
		}

		// System Exclusive (0xF0)
		if (status === 0xF0) {
			this.handleSysEx(message.data);
		}
	}

	private handleProgramChange(program: number) {
		const filePath = this.settings.songMappings[program];
		if (filePath) {
			this.openNote(filePath);
		}
	}

	private handleSysEx(data: Uint8Array) {
		// Parse MIDI sysex for song selection
		// Common format: F0 <manufacturer> <message type> <song number> F7
		// Example: F0 43 12 <program> F7 (Yamaha format)
		
		if (data.length < 4) {
			return;
		}

		// Check for Yamaha sysex (43) with program data
		if (data[0] === 0xF0 && data[1] === 0x43 && data[data.length - 1] === 0xF7) {
			// Extract program number (typically at data[3])
			const program = data[3];
			this.handleProgramChange(program);
		}
	}

	private async openNote(filePath: string) {
		try {
			const file = this.app.vault.getAbstractFileByPath(filePath);
			if (file) {
				await this.app.workspace.getLeaf().openFile(file as any);
				console.log(`Opened: ${filePath}`);
			} else {
				console.warn(`File not found: ${filePath}`);
			}
		} catch (error) {
			console.error(`Failed to open note: ${error}`);
		}
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class MidiSongSelectSettingTab extends PluginSettingTab {
	plugin: MidiSongSelectPlugin;

	constructor(app: App, plugin: MidiSongSelectPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		new Setting(containerEl)
			.setName('Enable MIDI input')
			.setDesc('Listen for incoming MIDI messages')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.enabled)
				.onChange(async (value) => {
					this.plugin.settings.enabled = value;
					await this.plugin.saveSettings();
					if (value) {
						this.plugin.enableMidiInput();
					} else {
						this.plugin.disableMidiInput();
					}
				}));

		new Setting(containerEl)
			.setName('MIDI Device')
			.setDesc('Select which MIDI input device to listen to')
			.addDropdown(async (dropdown) => {
				try {
					if (navigator.requestMIDIAccess) {
						const midiAccess = await navigator.requestMIDIAccess();
						const inputs: MIDIInput[] = [];
						
						// MIDIInputMap is iterable
						for (const input of midiAccess.inputs as any) {
							inputs.push(input[1]);
						}

						for (const input of inputs) {
							dropdown.addOption(input.id, input.name || 'Unknown Device');
						}

						dropdown.setValue(this.plugin.settings.midiDeviceId);
						dropdown.onChange(async (value) => {
							this.plugin.settings.midiDeviceId = value;
							await this.plugin.saveSettings();
							if (this.plugin.settings.enabled) {
								this.plugin.enableMidiInput();
							}
						});
					}
				} catch (error) {
					console.error('Failed to get MIDI devices:', error);
				}
			});

		containerEl.createEl('h2', { text: 'Program to Song Mappings' });
		containerEl.createEl('p', { text: 'Map MIDI program numbers to note files' });

		// TODO: Add UI for managing song mappings
	}
}

