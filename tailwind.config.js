/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        prism: {
          violet: '#6555D9',
          blue: '#3478E5',
          teal: '#12A89A',
          emerald: '#35A66F',
          amber: '#D7A52E',
          orange: '#F07835',
          pink: '#E65372',
          purple: '#B44BC2',
          red: '#E34B3F',
          cyan: '#28A6C5',
          slate: '#344054',
          bgLight: '#F5F6FA',
          bgDark: '#0B1120',
          chromeDark: '#0F172A',
          cardDark: '#131C31',
          surfaceDark: '#1B2640',
          borderDark: '#24324D',
        },
        brand: {
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#16a34a',
          600: '#15803d',
          700: '#166534',
          800: '#14532d',
          900: '#052e16',
        },
        navy: {
          800: '#1e293b',
          900: '#0f172a',
          950: '#020617',
        }
      }
    },
  },
  plugins: [],
}
