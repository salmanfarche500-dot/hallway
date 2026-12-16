/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#11131a',
        panel: '#191c26',
        raise: '#232738',
        line: '#2c3142',
        mute: '#9399ad',
        snow: '#ecebf3',
        lamp: '#ffb547',
        danger: '#ff6b7a',
        ok: '#58d6a4',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['"DM Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
