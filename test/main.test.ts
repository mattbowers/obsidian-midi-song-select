jest.mock('obsidian', () => ({
	App: class {},
	DropdownComponent: class {},
	MarkdownView: class {},
	Notice: class {},
	Plugin: class {},
	PluginSettingTab: class {},
	Setting: class {},
	TFile: class {},
	prepareSimpleSearch: jest.fn()
}), {virtual: true});

import MidiSongSelectPlugin, {buildSongTitleSysEx, encodeSongTitleAsAscii} from '../src/main';

function createPlugin(): MidiSongSelectPlugin {
	return new MidiSongSelectPlugin({} as never, {
		id: 'obsidian-midi-song-select',
		name: 'Obsidian MIDI Song Select',
		version: '1.0.0',
		minAppVersion: '0.0.0',
		description: '',
		author: '',
		isDesktopOnly: false
	} as never);
}

describe('song title MIDI encoding', () => {
	it('encodes note titles as trimmed uppercase ASCII', () => {
		expect(encodeSongTitleAsAscii('  Hello World  ')).toEqual([72, 69, 76, 76, 79, 32, 87, 79, 82, 76, 68]);
	});

	it('replaces non-ASCII characters with question marks', () => {
		expect(encodeSongTitleAsAscii('Beyoncé')).toEqual([66, 69, 89, 79, 78, 67, 63]);
	});

	it('wraps the payload in SysEx markers', () => {
		expect(Array.from(buildSongTitleSysEx('mix'))).toEqual([0xF0, 77, 73, 88, 0xF7]);
	});
});

describe('MIDI output settings', () => {
	it('defaults MIDI output to disabled when loading settings', async () => {
		const plugin = createPlugin() as any;
		plugin.loadData = jest.fn().mockResolvedValue({
			midiInputEnabled: true,
			midiInputDeviceId: 'input-1',
			midiOutputDeviceId: 'output-1'
		});

		await plugin.loadSettings();

		expect(plugin.settings).toEqual({
			midiInputEnabled: true,
			midiOutputEnabled: false,
			midiInputDeviceId: 'input-1',
			midiOutputDeviceId: 'output-1'
		});
	});

	describe('MIDI control changes', () => {
		it('pages the active note up when CC 14 is received', () => {
			const plugin = createPlugin() as any;
			const applyScroll = jest.fn();

			plugin.app = {
				workspace: {
					getActiveViewOfType: jest.fn().mockReturnValue({
						contentEl: {clientHeight: 480},
						containerEl: {clientHeight: 0},
						currentMode: {
							getScroll: jest.fn().mockReturnValue(960),
							applyScroll
						}
					})
				}
			};

			plugin.handleMidiMessage({data: Uint8Array.from([0xB0, 14, 127])});

			expect(applyScroll).toHaveBeenCalledWith(480);
		});

		it('pages the active note down when CC 15 is received', () => {
			const plugin = createPlugin() as any;
			const applyScroll = jest.fn();

			plugin.app = {
				workspace: {
					getActiveViewOfType: jest.fn().mockReturnValue({
						contentEl: {clientHeight: 320},
						containerEl: {clientHeight: 0},
						currentMode: {
							getScroll: jest.fn().mockReturnValue(640),
							applyScroll
						}
					})
				}
			};

			plugin.handleMidiMessage({data: Uint8Array.from([0xB0, 15, 127])});

			expect(applyScroll).toHaveBeenCalledWith(960);
		});

		it('pages the active PDF note down when no markdown view is active', () => {
			const plugin = createPlugin() as any;
			const scrollContainer = {
				clientHeight: 300,
				scrollHeight: 1200,
				scrollTop: 150,
				style: {overflowY: 'auto'},
				querySelectorAll: (): never[] => []
			};
			const pdfView = {
				querySelectorAll: (): typeof scrollContainer[] => [scrollContainer]
			};

			plugin.app = {
				workspace: {
					getActiveViewOfType: jest.fn().mockReturnValue(null),
					getMostRecentLeaf: jest.fn().mockReturnValue({
						view: {
							containerEl: pdfView,
							getViewType: () => 'pdf'
						}
					})
				}
			};

			plugin.handleMidiMessage({data: Uint8Array.from([0xB0, 15, 127])});

			expect(scrollContainer.scrollTop).toBe(450);
		});

		it('ignores zero-value control changes', () => {
			const plugin = createPlugin() as any;
			plugin.pageActiveNote = jest.fn();

			plugin.handleMidiMessage({data: Uint8Array.from([0xB0, 14, 0])});
			plugin.handleMidiMessage({data: Uint8Array.from([0xB0, 15, 0])});

			expect(plugin.pageActiveNote).not.toHaveBeenCalled();
		});
	});

	it('does not send song titles when MIDI output is disabled', async () => {
		const plugin = createPlugin() as any;
		const send = jest.fn();

		plugin.settings = {
			midiInputEnabled: true,
			midiOutputEnabled: false,
			midiInputDeviceId: 'input-1',
			midiOutputDeviceId: 'output-1'
		};
		plugin.midiOutput = {send} as unknown as MIDIOutput;
		plugin.getSelectedMidiOutput = jest.fn().mockResolvedValue({send});

		await plugin.sendSongTitleForFile({basename: 'Song A', path: 'Song A.md'});

		expect(plugin.getSelectedMidiOutput).not.toHaveBeenCalled();
		expect(send).not.toHaveBeenCalled();
		expect(plugin.midiOutput).toBeNull();
	});
});
