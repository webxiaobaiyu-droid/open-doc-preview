// 本地矢量插画，无需请求外部图像或字体。
export function Illustration() {
  return (
    <svg viewBox="0 0 540 440" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="blue" x2=".8" y2="1">
          <stop stopColor="#79b9ff" />
          <stop offset="1" stopColor="#146bfc" />
        </linearGradient>
        <linearGradient id="paper" x2=".45" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#f5faff" />
        </linearGradient>
        <linearGradient id="shade" x2="0" y2="1">
          <stop stopColor="#2182ff" stopOpacity=".32" />
          <stop offset="1" stopColor="#2182ff" stopOpacity="0" />
        </linearGradient>
        <filter id="lift" x="-50%" y="-50%" width="200%" height="220%">
          <feDropShadow dx="0" dy="15" stdDeviation="16" floodColor="#2c65d1" floodOpacity=".16" />
        </filter>
      </defs>
      <circle cx="257" cy="224" r="202" stroke="#d3e5ff" />
      <circle cx="257" cy="224" r="166" fill="#daeaff" opacity=".7" />
      <g stroke="#a8cdff" strokeWidth="2" strokeDasharray="5 6">
        <path d="M53 222v100h172M333 88h133v139" />
      </g>
      <g fill="#83b9ff" stroke="white" strokeWidth="4">
        <circle cx="53" cy="221" r="7" />
        <circle cx="466" cy="227" r="7" />
        <circle cx="395" cy="375" r="6" />
      </g>
      <g transform="rotate(-12 255 224)" filter="url(#lift)">
        <rect x="144" y="72" width="216" height="282" rx="17" fill="url(#blue)" />
        <path d="M282 72h60q18 0 18 18v69z" fill="#2080ff" opacity=".5" />
      </g>
      <g transform="rotate(6 259 224)" filter="url(#lift)">
        <rect
          x="164"
          y="66"
          width="210"
          height="280"
          rx="14"
          fill="url(#paper)"
          stroke="white"
          strokeWidth="3"
        />
        <rect x="190" y="95" width="42" height="42" rx="10" fill="url(#blue)" />
        <path d="M199 106l10 3v18l-10-3z" fill="#c2e0ff" />
        <path d="M212 109l11-4v19l-11 3z" fill="white" />
        <path d="M252 108h70" stroke="#589fff" strokeLinecap="round" strokeWidth="10" />
        <path
          d="M252 125h45M194 165h148M194 182h88M194 307h67"
          stroke="#d5e6fe"
          strokeWidth="8"
          strokeLinecap="round"
        />
        {[25, 44, 32, 66, 54, 82].map((h, i) => (
          <rect
            key={i}
            x={192 + i * 26}
            y={286 - h}
            width="15"
            height={h}
            rx="4"
            fill={i % 2 ? 'url(#blue)' : '#a0ceff'}
          />
        ))}
      </g>
      <g filter="url(#lift)" transform="translate(46 169)">
        <rect width="146" height="105" rx="14" fill="white" />
        <rect x="16" y="16" width="35" height="6" rx="3" fill="#abcfff" />
        <path d="M16 78 39 58 59 64 80 42 101 54 130 29V91H16z" fill="url(#shade)" />
        <path
          d="M16 78 39 58 59 64 80 42 101 54 130 29"
          stroke="#2385ff"
          strokeWidth="4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx="80" cy="42" r="6" fill="#fff" stroke="#2385ff" strokeWidth="3" />
      </g>
      <g filter="url(#lift)" transform="translate(383 270)">
        <circle r="56" fill="white" stroke="#deebff" strokeWidth="3" />
        <circle r="46" fill="url(#blue)" />
        <path
          d="m-20 0 14 14 27-28"
          stroke="#fff"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path
        d="M94 83v20m-10-10h20m306 56v14m-7-7h14M129 365v12m-6-6h12"
        stroke="#86baff"
        strokeLinecap="round"
        strokeWidth="4"
      />
    </svg>
  )
}
