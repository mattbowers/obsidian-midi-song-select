jest.mock('obsidian', () => ({
	App: class {},
	DropdownComponent: class {},
	Notice: class {},
	Plugin: class {},
	PluginSettingTab: class {},
	Setting: class {},
	TFile: class {},
	prepareSimpleSearch: jest.fn()
}), {virtual: true});

import {buildSongTitleSysEx, encodeSongTitleAsAscii} from '../src/main';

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
