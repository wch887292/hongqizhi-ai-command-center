/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // 虹启智品牌色
        brand: {
          50: '#eef4ff',
          100: '#d9e6ff',
          200: '#b8d1ff',
          300: '#8ab5ff',
          400: '#5b8fff',
          500: '#3a6df5',
          600: '#264fd8',
          700: '#1f3ba8',
          800: '#1a2f80',
          900: '#152459',
        },
        surface: {
          50: '#f7f8fa',
          100: '#eef0f3',
          200: '#e3e6ea',
          700: '#2b3140',
          800: '#1c2030',
          900: '#12141d',
          950: '#0b0d14',
        },
      },
    },
  },
  plugins: [],
};