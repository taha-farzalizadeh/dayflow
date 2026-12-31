// Fixed coordinates keep the moon and its reflection aligned across screen sizes.
export function Nightscape() {
  return (
    <svg className="nightscape" aria-hidden="true" viewBox="0 0 420 214" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="sky" cx="74%" cy="57%" r="64%">
          <stop stopColor="#f5c4bb" />
          <stop offset=".18" stopColor="#b8a4e6" />
          <stop offset=".43" stopColor="#57528b" />
          <stop offset=".76" stopColor="#23223e" />
          <stop offset="1" stopColor="#0c0c14" />
        </radialGradient>
        <linearGradient id="lake" x2="0" y2="1">
          <stop stopColor="#8879ae" />
          <stop offset=".23" stopColor="#3d365f" />
          <stop offset="1" stopColor="#0a0a11" />
        </linearGradient>
        <linearGradient id="shade">
          <stop stopColor="#07070b" stopOpacity=".86" />
          <stop offset=".35" stopColor="#07070b" stopOpacity=".57" />
          <stop offset=".67" stopColor="#07070b" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="floor" x2="0" y2="1">
          <stop stopColor="#08080d" stopOpacity="0" />
          <stop offset="1" stopColor="#08080d" />
        </linearGradient>
      </defs>
      <rect width="420" height="214" fill="url(#sky)" />
      <g fill="#fff">
        {Array.from({ length: 92 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 173.7) % 419}
            cy={((i + 17) ** 2 * 2.41) % 105}
            r={i % 11 === 0 ? 1 : 0.55}
            opacity={0.2 + (i % 7) / 10}
          />
        ))}
      </g>
      <circle cx="315" cy="76" r="37" fill="#ffe7d9" opacity=".085" />
      <circle cx="315" cy="76" r="31" fill="#fff1e3" />
      <path
        fill="#8c7db6"
        d="M0 98L138 75 175 86 199 76 218 89 244 87 277 107 294 101 311 111 337 98 353 103 420 74V140H0Z"
      />
      <path
        fill="#5b5384"
        d="M0 74L105 91 136 79 153 86 164 84 209 105 249 101 280 111 301 118 344 104 373 88 420 83V143H0Z"
      />
      <path
        fill="#332f52"
        d="M0 85L97 106 139 101 183 114 205 111 255 124 291 127 330 121 344 116 367 114 420 90V143H0Z"
      />
      <path
        fill="#181626"
        d="M0 59Q61 62 111 94L137 99 165 117 248 132 343 130 364 122 384 119 420 96V145H0Z"
      />
      <path fill="url(#lake)" d="M0 133H420V214H0Z" />
      <g strokeLinecap="round">
        {Array.from({ length: 31 }, (_, i) => {
          const y = 134 + i * 1.9,
            x = 315 + Math.sin(i * 42) * i * 0.7,
            r = 3 + Math.cos(i * 7) * 3 + i * 0.44;
          return <path key={i} stroke="#ffe1d2" opacity={0.8 - i * 0.025} d={`M${x - r} ${y}h${2 * r}`} />;
        })}
      </g>
      <path
        fill="#090910"
        d="M0 111L90 104 140 123 216 136 279 143 142 147 237 171 0 201ZM420 114L399 121 376 137 345 141 401 143 363 156 420 168Z"
      />
      <rect width="420" height="214" fill="url(#shade)" />
      <rect y="125" width="420" height="89" fill="url(#floor)" />
    </svg>
  );
}
