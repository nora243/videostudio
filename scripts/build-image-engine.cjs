const fs = require('node:fs');
const path = require('node:path');
const upstream = path.resolve(process.argv[2] || 'E:/Projects/gemini-watermark-remover');
const esbuild = require(path.join(upstream, 'node_modules/esbuild'));

esbuild.buildSync({
  entryPoints: [path.join(upstream, 'src/sdk/image-data.js')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  minify: true,
  outfile: path.resolve('src/vendor/gwr/image-engine.cjs')
});
console.log('Bundled src/vendor/gwr/image-engine.cjs');
