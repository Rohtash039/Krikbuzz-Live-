// Compresses the built files once, at full strength, so the server never does it per visitor.
// The main script was being compressed again for every one of them.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function compressPlugin() {
  let assets;
  return {
    name: 'precompress',
    configResolved(config) { assets = `${config.build.outDir}/assets`; },
    closeBundle() {
      for (const name of fs.readdirSync(assets).filter((f) => /\.(js|css)$/.test(f))) {
        const source = fs.readFileSync(`${assets}/${name}`);
        fs.writeFileSync(`${assets}/${name}.br`,
          zlib.brotliCompressSync(source, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }));
        fs.writeFileSync(`${assets}/${name}.gz`, zlib.gzipSync(source, { level: 9 }));
      }
    },
  };
}
