import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import terser from '@rollup/plugin-terser';
import styles from 'rollup-plugin-styler';
import autoprefixer from 'autoprefixer';

/**
 * Produce one browser ESM file and one extracted CSS file where required.
 * Dependencies are resolved from the application root; no package is left
 * as a bare browser import.
 */
export async function bundleApplication({
  entryFile,
  projectRoot,
  outputRoot,
  javascriptFile = 'app.js',
  stylesheetFile = 'app.css'
} = {}) {
  if (!entryFile || !projectRoot || !outputRoot) {
    throw new TypeError('entryFile, projectRoot and outputRoot are required for a Vundeka production bundle.');
  }

  let bundle;
  try {
    bundle = await rollup({
      input: entryFile,
      treeshake: {
        propertyReadSideEffects: true
      },
      plugins: [
        styles({
          mode: ['extract', stylesheetFile],
          minimize: true,
          autoModules: true,
          plugins: [autoprefixer()]
        }),
        json(),
        nodeResolve({
          browser: true,
          preferBuiltins: false,
          rootDir: projectRoot,
          modulePaths: [projectRoot + '/node_modules'],
          exportConditions: ['browser', 'import', 'default']
        }),
        commonjs(),
        terser({
          maxWorkers: 2,
          format: { comments: false },
          compress: true,
          mangle: true
        })
      ],
      onwarn(warning, warn) {
        if (warning.code === 'UNRESOLVED_IMPORT') {
          throw new Error('Production bundling could not resolve ' + warning.source +
            ' imported by ' + warning.exporter +
            '. Declare and install the dependency in package.json.');
        }
        warn(warning);
      }
    });

    const generated = await bundle.write({
      file: outputRoot + '/' + javascriptFile,
      format: 'es',
      inlineDynamicImports: true,
      sourcemap: false,
      compact: true,
      assetFileNames: assetInfo => assetInfo.name === stylesheetFile ? stylesheetFile : 'assets/[name]-[hash][extname]'
    });

    const outputFiles = generated.output.map(item => item.fileName).sort();
    const stylesheet = outputFiles.includes(stylesheetFile) ? stylesheetFile : null;
    if (!outputFiles.includes(javascriptFile)) {
      throw new Error('Rollup did not emit the Vundeka JavaScript application bundle.');
    }

    return {
      javascript: javascriptFile,
      stylesheet,
      files: outputFiles,
      format: 'esm',
      minified: true,
      singleFile: true
    };
  } finally {
    if (bundle) await bundle.close();
  }
}
