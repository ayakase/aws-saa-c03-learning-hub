import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const twPlugin = tailwindcss();

export default {
  plugins: [
    ...twPlugin.plugins.map((fn) => (root, result) => {
      if (root.source?.input?.file?.includes('node_modules')) return;
      return fn(root, result);
    }),
    autoprefixer(),
  ],
};
