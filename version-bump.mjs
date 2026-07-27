import * as fs from 'fs';
import * as path from 'path';

const targetVersion = process.env.npm_package_version;
if (!targetVersion) {
	throw new Error('Unable to find target version in package.json');
}

// Read manifest, update version, and save
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const oldVersion = manifest.version;
manifest.version = targetVersion;
fs.writeFileSync('manifest.json', JSON.stringify(manifest, null, '\t'));

// Update versions.json, or create it
const versionsFile = path.join('versions.json');
const versions = JSON.parse(fs.existsSync(versionsFile) ? fs.readFileSync(versionsFile, 'utf8') : '{}');
versions[targetVersion] = manifest.minAppVersion;
fs.writeFileSync(versionsFile, JSON.stringify(versions, null, '\t'));

console.log(`Version bumped from ${oldVersion} to ${targetVersion}`);
