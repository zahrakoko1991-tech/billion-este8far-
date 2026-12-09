/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Plus Jakarta Sans', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        radar: {
          bg: '#0a0e17',
          card: '#111827',
          border: '#1f293d',
          accent: '#10b981',
          danger: '#ef4444',
          warning: '#f59e0b',
          neutral: '#64748b',
          cyan: '#06b6d4'
        }
      }
    },
  },
  plugins: [],
}
