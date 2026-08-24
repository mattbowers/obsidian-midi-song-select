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
const NON_COMMERCIAL_MANUFACTURER_ID = 0x7D;

interface PdfJsViewer {
	currentPageNumber: number;
	pagesCount: number;
}

interface InternalPdfViewLike {
	getViewType(): string;
	viewer?: PDFViewerComponentLike;
	[key: string]: unknown;
}

interface PDFViewerChildLike {
	pdfViewer?: {
		pdfViewer?: PdfJsViewer;
	};
}

interface PDFViewerComponentLike {
	child?: PDFViewerChildLike;
	then?: (callback: (child: PDFViewerChildLike) => void) => unknown;
}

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
				void this.handleOpenedSongFile(file);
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
			void this.pageActiveNote('up');
			return;
		}

		if (controllerNumber === PAGE_DOWN_CONTROL_CHANGE) {
			void this.pageActiveNote('down');
		}
	}

	private async pageActiveNote(direction: 'up' | 'down') {
		const pdfViewer = await this.getActivePdfJsViewer();
		if (pdfViewer) {
			const currentPage = pdfViewer.currentPageNumber;
			const pageCount = pdfViewer.pagesCount;
			const pageDelta = direction === 'up' ? -2 : 2;
			const targetPage = Math.min(pageCount, Math.max(1, currentPage + pageDelta));
			this.setPdfPage(pdfViewer, targetPage);
			return;
		}

		console.warn('Unable to page PDF note: no compatible PDF navigation API found');
	}

	private setPdfPage(pdfViewer: PdfJsViewer, pageNumber: number) {
		const targetPage = Math.min(pdfViewer.pagesCount, Math.max(1, pageNumber));

		if (targetPage === pdfViewer.currentPageNumber) {
			return;
		}

		pdfViewer.currentPageNumber = targetPage;
	}

	private async getActivePdfJsViewer(): Promise<PdfJsViewer | null> {
		const activeLeaf = this.app.workspace.activeLeaf;
		if (!activeLeaf) {
			return null;
		}

		await activeLeaf.loadIfDeferred();

		const activeView = activeLeaf.view as unknown as InternalPdfViewLike;
		if (activeView instanceof MarkdownView) {
			return null;
		}

		if (activeView.getViewType() !== 'pdf') {
			return null;
		}

		return await this.getPdfJsViewerFromView(activeView);
	}

	private async getPdfJsViewerFromView(view: InternalPdfViewLike): Promise<PdfJsViewer | null> {
		// PDF++ accesses Obsidian's PDF.js viewer as:
		// view.viewer.child?.pdfViewer?.pdfViewer
		const directViewer = view.viewer?.child?.pdfViewer?.pdfViewer;
		if (directViewer) {
			return directViewer;
		}

		const viewerComponent = view.viewer;
		if (!viewerComponent?.then) {
			return null;
		}

		return await new Promise<PdfJsViewer | null>((resolve) => {
			viewerComponent.then!((child) => {
				resolve(child?.pdfViewer?.pdfViewer ?? null);
			});
		});
	}

	private handleSysEx(data: Uint8Array) {
		if (data.length < 4) {
			return;
		}

		if (data[0] === 0xF0 && data[data.length - 1] === 0xF7) {
			if (data[1] !== NON_COMMERCIAL_MANUFACTURER_ID) {
				return;
			}

			const titleBytes = data.slice(2, data.length - 1);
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
				try {
					await this.app.workspace.getLeaf().openFile(file);
				} finally {
					if (this.suppressedOutgoingFilePath === file.path) {
						this.suppressedOutgoingFilePath = null;
					}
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

	private async handleOpenedSongFile(file: TFile) {
		try {
			if (file.extension === 'pdf') {
				const pdfViewer = await this.waitForPdfViewerReady();
				if (pdfViewer) {
					this.setPdfPage(pdfViewer, 1);
				}
			}
		} finally {
			if (this.suppressedOutgoingFilePath === file.path) {
				this.suppressedOutgoingFilePath = null;
			}
		}
	}

	private async waitForPdfViewerReady(): Promise<PdfJsViewer | null> {
		const maxAttempts = 100;
		const delayMs = 50;

		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			const pdfViewer = await this.getActivePdfJsViewer();
			if (pdfViewer && pdfViewer.pagesCount > 0) {
				return pdfViewer;
			}
			await new Promise((resolve) => setTimeout(resolve, delayMs));
		}

		console.warn('PDF viewer did not load within timeout');
		return null;
	}

	private findSongFileByTitle(songTitle: string): TFile | null {
		const lowerTitle = songTitle.toLowerCase();
		const songFiles = this.app.vault.getFiles().filter((file) => {
			const extension = file.extension.toLowerCase();
			return extension === 'md' || extension === 'pdf';
		});

		const exactBasenameMatch = songFiles.find((file) => file.basename.toLowerCase() === lowerTitle);
		if (exactBasenameMatch) {
			return exactBasenameMatch;
		}

		const exactLinkMatch = this.app.metadataCache.getFirstLinkpathDest(songTitle, '');
		if (exactLinkMatch && (exactLinkMatch.extension === 'md' || exactLinkMatch.extension === 'pdf')) {
			return exactLinkMatch;
		}

		const search = prepareSimpleSearch(songTitle);
		let bestMatch: TFile | null = null;
		let bestScore = Number.NEGATIVE_INFINITY;

		for (const file of songFiles) {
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
