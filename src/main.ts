import {App, Notice, Plugin, PluginSettingTab, prepareSimpleSearch, Setting, TFile} from 'obsidian';

interface MidiSongSelectSettings {
	enabled: boolean;
	midiDeviceId: string;
}

const DEFAULT_SETTINGS: MidiSongSelectSettings = {
	enabled: false,
	midiDeviceId: ''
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

			this.midiAccess = await navigator.requestMIDIAccess({sysex: true});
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
		const [status] = message.data;

		// System Exclusive (0xF0)
		if (status === 0xF0) {
			this.handleSysEx(message.data);
		}
	}

	private handleSysEx(data: Uint8Array) {
		// Parse MIDI sysex for song selection
		// Format: F0 <song title> F7
		// Where song title is a variable-length string encoded in the data
		
		if (data.length < 3) {
			return;
		}

		// Check for sysex start (F0) and end (F7)
		if (data[0] === 0xF0 && data[data.length - 1] === 0xF7) {
			// Extract song title from bytes between F0 and F7
			// Convert bytes to string, skipping the F0 and F7 markers
			const titleBytes = data.slice(1, data.length - 1);
			const songTitle = String.fromCharCode(...Array.from(titleBytes));
			
			// Find and open the song file by title
			this.openSongByTitle(songTitle);
		}
	}

	private async openSongByTitle(songTitle: string) {
		try {
			const normalizedTitle = songTitle.trim();
			if (!normalizedTitle) {
				console.warn('Received an empty song title');
				new Notice('Received an empty song title');
				return;
			}

			const file = this.findSongFileByTitle(normalizedTitle);
			if (file) {
				await this.app.workspace.getLeaf().openFile(file);
				console.log(`Opened: ${file.path}`);
				return;
			}
			
			console.warn(`Song file matching "${normalizedTitle}" not found`);
			new Notice(`Song file matching "${normalizedTitle}" not found`);
		} catch (error) {
			console.error(`Failed to open song by title: ${error}`);
		}
	}

	private findSongFileByTitle(songTitle: string): TFile | null {
		const lowerTitle = songTitle.toLowerCase();
		const markdownFiles = this.app.vault.getMarkdownFiles();

		const exactBasenameMatch = markdownFiles.find((file) => file.basename.toLowerCase() === lowerTitle);
		if (exactBasenameMatch) {
			return exactBasenameMatch;
		}

		const exactLinkMatch = this.app.metadataCache.getFirstLinkpathDest(songTitle, '');
		if (exactLinkMatch) {
			return exactLinkMatch;
		}

		const search = prepareSimpleSearch(songTitle);
		let bestMatch: TFile | null = null;
		let bestScore = Number.NEGATIVE_INFINITY;

		for (const file of markdownFiles) {
			const result = search(file.basename) ?? search(file.path);
			if (result && result.score > bestScore) {
				bestMatch = file;
				bestScore = result.score;
			}
		}

		return bestMatch;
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
	}
}
