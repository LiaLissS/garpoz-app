import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// base relativa: funciona en GitHub Pages (subcarpeta), en local y en cualquier hosting estático.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
})
