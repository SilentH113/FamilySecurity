// Builds public/family-map.apk using only the Android SDK and Android Studio's Java.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VERSION = 1; // raise by 1 for every update sent to the phones
const here = import.meta.dirname;
const sdk = process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android/Sdk');
const jbr = process.env.STUDIO_JDK || 'C:/Program Files/Android/Android Studio/jbr';
const tools = join(sdk, 'build-tools/36.0.0');
const jar = join(sdk, 'platforms/android-36/android.jar');
const out = join(here, 'out');
const apk = process.argv[2] || join(here, '../public/family-map.apk');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit', cwd: out });
const java = (...args) => run(join(jbr, 'bin/java.exe'), ...args);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'classes'), { recursive: true });
run(join(tools, 'aapt2.exe'), 'compile', '--dir', join(here, 'res'), '-o', 'res.zip');
run(join(tools, 'aapt2.exe'), 'link', '-o', 'base.apk', '-I', jar, '--manifest', join(here, 'AndroidManifest.xml'),
  '--java', 'gen', '--min-sdk-version', '26', '--target-sdk-version', '34',
  '--version-code', `${VERSION}`, '--version-name', `1.${VERSION}`, 'res.zip');
const src = join(here, 'src/com/familymap');
run(join(jbr, 'bin/javac.exe'), '-Xlint:-options', '-encoding', 'UTF-8', '--release', '11', '-cp', jar, '-d', 'classes',
  join(out, 'gen/com/familymap/R.java'), ...readdirSync(src).map((f) => join(src, f)));
const classes = readdirSync(join(out, 'classes/com/familymap')).map((f) => join(out, 'classes/com/familymap', f));
java('-cp', join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '26', '--lib', jar, '--output', '.', ...classes);
run(join(jbr, 'bin/jar.exe'), 'uf', 'base.apk', 'classes.dex');
run(join(tools, 'zipalign.exe'), '-f', '4', 'base.apk', 'aligned.apk');

// Phones accept updates only when signed with this same key. Back up the signing folder.
const signing = join(here, 'signing');
const store = join(signing, 'family.p12');
const pass = join(signing, 'password.txt');
if (!existsSync(store)) {
  mkdirSync(signing, { recursive: true });
  writeFileSync(pass, randomBytes(24).toString('hex'));
  run(join(jbr, 'bin/keytool.exe'), '-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-storepass:file', pass,
    '-alias', 'family', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Family Map');
}
java('-jar', join(tools, 'lib/apksigner.jar'), 'sign', '--ks', store, '--ks-pass', `file:${pass}`, '--out', apk, 'aligned.apk');
java('-jar', join(tools, 'lib/apksigner.jar'), 'verify', '--verbose', apk);
rmSync(`${apk}.idsig`, { force: true });
console.log(`Built ${apk} (${Math.round(readFileSync(apk).length / 1024)} KB)`);
