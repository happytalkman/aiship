export function Brand() {
  return (
    <a href="/#top" className="brand" aria-label="해양경찰청 첫 화면">
      <svg viewBox="0 0 72 62" aria-hidden="true">
        <g fill="#ffda79">
          <path
            id="wing"
            d="M32 23C22 15 8 17 1 7Q2 15 9 18L4 17Q6 23 14 25L9 24Q13 30 19 30L16 31Q20 35 26 35L32 32Z"
          />
          <use href="#wing" transform="translate(72 0) scale(-1 1)" />
          <path d="M34 14L29 11L34 10Q34 6 40 9L38 12L39 18L34 19Z" />
        </g>
        <g fill="none" stroke="#ffda79" strokeWidth="3">
          <circle cx="36" cy="6" r="4" />
          <path d="M36 9V57M14 38Q17 51 36 56Q55 51 58 38M10 44L14 37L20 42M52 42L58 37L62 44M27 47H45" />
        </g>
        <circle
          cx="36"
          cy="31"
          r="14"
          stroke="#ffda79"
          strokeWidth="2"
          fill="#08294e"
        />
        <circle
          cx="36"
          cy="31"
          r="10.4"
          fill="#0079d8"
          stroke="white"
          strokeWidth="1.6"
        />
        <path
          d="M26 31A10 10 0 0 1 46 31C46 24.5 38.5 24.5 36 31S26 37.5 26 31"
          fill="#ff5459"
        />
      </svg>
      <span>
        해양경찰청<small>KOREA COAST GUARD</small>
      </span>
    </a>
  );
}
