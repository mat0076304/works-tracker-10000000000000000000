import { defineConfig } from 'vite';

// base نسبي حتى يعمل الموقع على GitHub Pages تحت أي اسم مستودع.
export default defineConfig({
  base: './',
  build: { target: 'es2022' },
});
