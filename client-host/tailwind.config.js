/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        wood: { light: '#3E2817', DEFAULT: '#2D1B0E', dark: '#1F1209' },
        sunset: { light: '#FFA868', DEFAULT: '#FF8C42', dark: '#E06F24' },
        grass: { light: '#87A83E', DEFAULT: '#6B8E23', dark: '#556F1C' },
        cream: '#FFF3E0',
      },
      fontFamily: {
        display: ['Unbounded', 'system-ui', 'sans-serif'],
        body: ['Manrope', 'system-ui', 'sans-serif'],
      },
      borderWidth: { 3: '3px' },
      boxShadow: {
        chunky: '5px 5px 0 0 #000',
        'chunky-sm': '3px 3px 0 0 #000',
      },
    },
  },
  plugins: [],
};
