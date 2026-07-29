import {App, DropdownComponent, MarkdownView, Notice, Plugin, PluginSettingTab, prepareSimpleSearch, Setting, TFile} from 'obsidian';

interface MidiSongSelectSettings {
	midiInputEnabled: boolean;
	midiOutputEnabled: boolean;
	midiInputDeviceId: string;
	midiOutputDeviceId: string;
}

const DEFAULT_SETTINGS: MidiSongSelectSettings = {
	midiInputEnabled: false,
	midiOutputEnabled: false,
	midiInputDeviceId: '',
	midiOutputDeviceId: ''
};

const PAGE_UP_CONTROL_CHANGE = 14;
const PAGE_DOWN_CONTROL_CHANGE = 15;

export function encodeSongTitleAsAscii(songTitle: string): number[] {
	return Array.from(songTitle.trim().toUpperCase(), (character) => {
		const codePoint = character.charCodeAt(0);
		return codePoint <= 0x7F ? codePoint : 0x3F;
	});
}

export function buildSongTitleSysEx(songTitle: string): Uint8Array {
	return Uint8Array.from([0xF0, ...encodeSongTitleAsAscii(songTitle), 0xF7]);
}

export default class MidiSongSelectPlugin extends Plugin {
	settings: MidiSongSelectSettings;
	midiAccess: MIDIAccess | null = null;
	midiInput: MIDIInput | null = null;
	midiOutput: MIDIOutput | null = null;
	private suppressedOutgoingFilePath: string | null = null;

	async onload() {
		await this.loadSettings();

		this.addSettingTab(new MidiSongSelectSettingTab(this.app, this));

		this.registerEvent(this.app.workspace.on('file-open', (file) => {
			if (file && file.path === this.suppressedOutgoingFilePath) {
				this.suppressedOutgoingFilePath = null;
				return;
			}

			void this.sendSongTitleForFile(file);
		}));

		if (this.settings.midiInputEnabled) {
			await this.enableMidiInput();
		}
	}

	onunload() {
		this.disableMidiInput();
		this.midiOutput = null;
	}

	private async requestMidiAccess(): Promise<MIDIAccess | null> {
		if (this.midiAccess) {
			return this.midiAccess;
		}

		if (!navigator.requestMIDIAccess) {
			console.error('Web MIDI API not supported in this browser');
			return null;
		}

		try {
			this.midiAccess = await navigator.requestMIDIAccess({sysex: true});
			return this.midiAccess;
		} catch (error) {
			console.error('Failed to access MIDI devices:', error);
			return null;
		}
	}

	private getMidiInputs(access: MIDIAccess): MIDIInput[] {
		return Array.from(access.inputs as unknown as Iterable<[string, MIDIInput]>, ([, input]) => input);
	}

	private getMidiOutputs(access: MIDIAccess): MIDIOutput[] {
		return Array.from(access.outputs as unknown as Iterable<[string, MIDIOutput]>, ([, output]) => output);
	}

	async getAvailableMidiInputs(): Promise<MIDIInput[]> {
		const access = await this.requestMidiAccess();
		return access ? this.getMidiInputs(access) : [];
	}

	async getAvailableMidiOutputs(): Promise<MIDIOutput[]> {
		const access = await this.requestMidiAccess();
		return access ? this.getMidiOutputs(access) : [];
	}

	private async getSelectedMidiOutput(): Promise<MIDIOutput | null> {
		const outputs = await this.getAvailableMidiOutputs();
		if (outputs.length === 0) {
			this.midiOutput = null;
			return null;
		}

		const selectedOutput = outputs.find((output) => output.id === this.settings.midiOutputDeviceId) ?? outputs[0];
		if (this.settings.midiOutputDeviceId !== selectedOutput.id) {
			this.settings.midiOutputDeviceId = selectedOutput.id;
			await this.saveSettings();
		}

		this.midiOutput = selectedOutput;
		return selectedOutput;
	}

	async enableMidiInput() {
		const access = await this.requestMidiAccess();
		if (!access) {
			return;
		}

		this.disableMidiInput();

		const inputs = this.getMidiInputs(access);
		const selectedInput = inputs.find((input) => input.id === this.settings.midiInputDeviceId) ?? inputs[0];

		if (!selectedInput) {
			console.error('No MIDI input devices found');
			return;
		}

		if (this.settings.midiInputDeviceId !== selectedInput.id) {
			this.settings.midiInputDeviceId = selectedInput.id;
			await this.saveSettings();
		}

		this.midiInput = selectedInput;
		this.midiInput.onmidimessage = (message: MIDIMessageEvent) => this.handleMidiMessage(message);
		console.log(`MIDI input enabled: ${selectedInput.name}`);
	}

	disableMidiInput() {
		if (!this.midiInput) {
			return;
		}

		this.midiInput.onmidimessage = null;
		this.midiInput = null;
		console.log('MIDI input disabled');
	}

	private handleMidiMessage(message: MIDIMessageEvent) {
		const [status, data1, data2 = 0] = message.data;

		if (status === 0xF0) {
			this.handleSysEx(message.data);
			return;
		}

		if ((status & 0xF0) === 0xB0) {
			this.handleControlChange(data1, data2);
		}
	}

	private handleControlChange(controllerNumber: number, value: number) {
		if (value === 0) {
			return;
		}

		if (controllerNumber === PAGE_UP_CONTROL_CHANGE) {
			this.pageActiveNote('up');
			return;
		}

		if (controllerNumber === PAGE_DOWN_CONTROL_CHANGE) {
			this.pageActiveNote('down');
		}
	}

	private pageActiveNote(direction: 'up' | 'down') {
		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (activeView) {
			const pageHeight = activeView.contentEl.clientHeight || activeView.containerEl.clientHeight;
			if (!pageHeight) {
				console.warn(`Cannot page ${direction}: active note height is unavailable`);
				return;
			}

			const nextScroll = activeView.currentMode.getScroll() + (direction === 'up' ? -pageHeight : pageHeight);
			activeView.currentMode.applyScroll(Math.max(0, nextScroll));
			return;
		}

		const activeLeaf = this.app.workspace.getMostRecentLeaf();
		const activeFileView = activeLeaf?.view as {
			containerEl?: HTMLElement;
			contentEl?: HTMLElement;
			getViewType?: () => string;
		} | null | undefined;
		const viewType = activeFileView?.getViewType?.();
		if (viewType !== 'pdf') {
			console.warn(`Cannot page ${direction}: no active markdown or PDF note`);
			return;
		}

		const scrollContainer = this.findScrollableContainer(activeFileView.contentEl ?? activeFileView.containerEl);
		if (!scrollContainer) {
			console.warn(`Cannot page ${direction}: active PDF scroll container is unavailable`);
			return;
		}

		scrollContainer.scrollTop = Math.max(0, scrollContainer.scrollTop + (direction === 'up' ? -scrollContainer.clientHeight : scrollContainer.clientHeight));
	}

	private findScrollableContainer(root: HTMLElement | undefined): HTMLElement | null {
		if (!root) {
			return null;
		}

		let fallbackScrollable: HTMLElement | null = null;
		const candidates = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))];

		for (const candidate of candidates) {
			if (candidate.scrollHeight <= candidate.clientHeight || candidate.clientHeight === 0) {
				continue;
			}

			const overflowY = globalThis.getComputedStyle?.(candidate).overflowY ?? candidate.style?.overflowY;
			if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
				return candidate;
			}

			if (!fallbackScrollable || (candidate.scrollHeight - candidate.clientHeight) > (fallbackScrollable.scrollHeight - fallbackScrollable.clientHeight)) {
				fallbackScrollable = candidate;
			}
		}

		return fallbackScrollable;
	}

	private handleSysEx(data: Uint8Array) {
		if (data.length < 3) {
			return;
		}

		if (data[0] === 0xF0 && data[data.length - 1] === 0xF7) {
			const titleBytes = data.slice(1, data.length - 1);
			const songTitle = String.fromCharCode(...Array.from(titleBytes));
			void this.openSongByTitle(songTitle);
		}
	}

	private async sendSongTitleForFile(file: TFile | null) {
		if (!file) {
			return;
		}

		if (!this.settings.midiOutputEnabled) {
			this.midiOutput = null;
			return;
		}

		const output = await this.getSelectedMidiOutput();
		if (!output) {
			return;
		}

		const message = buildSongTitleSysEx(file.basename);
		output.send(Array.from(message));
		console.log(`Sent song title sysex for: ${file.basename}`);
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
				this.suppressedOutgoingFilePath = file.path;
				await this.app.workspace.getLeaf().openFile(file);
				if (this.suppressedOutgoingFilePath === file.path) {
					this.suppressedOutgoingFilePath = null;
				}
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
		const loadedSettings = await this.loadData();
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loadedSettings);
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
			.setDesc('Listen for incoming MIDI SysEx song title messages')
			.addToggle((toggle) => toggle
				.setValue(this.plugin.settings.midiInputEnabled)
				.onChange(async (value) => {
					this.plugin.settings.midiInputEnabled = value;
					await this.plugin.saveSettings();
					if (value) {
						await this.plugin.enableMidiInput();
					} else {
						this.plugin.disableMidiInput();
					}
				}));

		new Setting(containerEl)
			.setName('MIDI input device')
			.setDesc('Select which MIDI input device to listen to')
			.addDropdown((dropdown) => {
				void this.populateDeviceDropdown({
					dropdown,
					loadOptions: () => this.plugin.getAvailableMidiInputs(),
					selectedValue: this.plugin.settings.midiInputDeviceId,
					emptyLabel: 'No MIDI inputs available',
					onChange: async (value) => {
						this.plugin.settings.midiInputDeviceId = value;
						await this.plugin.saveSettings();
						if (this.plugin.settings.midiInputEnabled) {
							await this.plugin.enableMidiInput();
						}
					}
				});
			});

		new Setting(containerEl)
			.setName('Enable MIDI output')
			.setDesc('Send MIDI SysEx song title messages when a note opens')
			.addToggle((toggle) => toggle
				.setValue(this.plugin.settings.midiOutputEnabled)
				.onChange(async (value) => {
					this.plugin.settings.midiOutputEnabled = value;
					if (!value) {
						this.plugin.midiOutput = null;
					}
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('MIDI output device')
			.setDesc('Select which MIDI output device receives song title SysEx when a note opens')
			.addDropdown((dropdown) => {
				void this.populateDeviceDropdown({
					dropdown,
					loadOptions: () => this.plugin.getAvailableMidiOutputs(),
					selectedValue: this.plugin.settings.midiOutputDeviceId,
					emptyLabel: 'No MIDI outputs available',
					onChange: async (value) => {
						this.plugin.settings.midiOutputDeviceId = value;
						this.plugin.midiOutput = null;
						await this.plugin.saveSettings();
					}
				});
			});
	}

	private async populateDeviceDropdown({
		dropdown,
		loadOptions,
		selectedValue,
		emptyLabel,
		onChange
	}: {
		dropdown: DropdownComponent;
		loadOptions: () => Promise<Array<MIDIInput | MIDIOutput>>;
		selectedValue: string;
		emptyLabel: string;
		onChange: (value: string) => Promise<void>;
	}) {
		try {
			const devices = await loadOptions();
			if (devices.length === 0) {
				dropdown.addOption('', emptyLabel);
				dropdown.setDisabled(true);
				dropdown.setValue('');
				return;
			}

			for (const device of devices) {
				dropdown.addOption(device.id, device.name || 'Unknown Device');
			}

			const resolvedValue = devices.some((device) => device.id === selectedValue) ? selectedValue : devices[0].id;
			dropdown.setValue(resolvedValue);
			dropdown.onChange((value) => {
				void onChange(value);
			});
		} catch (error) {
			console.error('Failed to get MIDI devices:', error);
			dropdown.addOption('', emptyLabel);
			dropdown.setDisabled(true);
			dropdown.setValue('');
		}
	}
}
