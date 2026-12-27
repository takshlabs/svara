// Interface icons from the Srāva product identity kit.
function icon(content) {
  return function BrandIcon({ size = 20, ...props }) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
        {...props}
      >
        {content}
      </svg>
    );
  };
}
export const LibraryBig = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(0.0 12 12)">
      <path d="M2 2H11V6L6 11H2Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(90.0 12 12)">
      <path d="M2 2H11V6L6 11H2Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(180.0 12 12)">
      <path d="M2 2H11V6L6 11H2Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(270.0 12 12)">
      <path d="M2 2H11V6L6 11H2Z" fillRule="evenodd" />
    </g>
    <path d="M12 7L17 12L12 17L7 12Z" fillRule="evenodd" />
  </g>,
);
export const ChartScatter = icon(
  <g fill="currentColor" color="currentColor">
    <path
      d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
      fillRule="evenodd"
    />
    <g transform="translate(0.5 0.5) scale(0.3333333333333333)">
      <path
        d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
        fillRule="evenodd"
      />
    </g>
    <g transform="translate(15.5 15.5) scale(0.3333333333333333)">
      <path
        d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
        fillRule="evenodd"
      />
    </g>
    <ellipse
      transform="rotate(0 12 12)"
      cx="12"
      cy="12"
      rx="9"
      ry="9"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
    />
  </g>,
);
export const History = icon(
  <g fill="currentColor" color="currentColor">
    <ellipse
      transform="rotate(0 12 12)"
      cx="12"
      cy="12"
      rx="9.5"
      ry="9.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    />
    <path d="M11 5H13V11L18 14L16 17L11 13Z" fillRule="evenodd" />
  </g>,
);
export const ListMusic = icon(
  <g fill="currentColor" color="currentColor">
    <path
      d="M1 7L12 1L23 7L12 13ZM1 11L4 9.5L12 15L20 9.5L23 11L12 18ZM1 16L4 14.5L12 20L20 14.5L23 16L12 23Z"
      fillRule="evenodd"
    />
  </g>,
);
export const Search = icon(
  <g fill="currentColor" color="currentColor">
    <ellipse
      transform="rotate(0 10 10)"
      cx="10"
      cy="10"
      rx="7.7"
      ry="7.7"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    />
    <g transform="translate(3.5 3.5) scale(0.5416666666666666)">
      <path
        d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
        fillRule="evenodd"
      />
    </g>
    <path d="M14 17L17 14L23 20L20 23Z" fillRule="evenodd" />
  </g>,
);
export const Settings = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(0.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(60.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(120.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(180.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(240.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(300.0 12 12)">
      <path d="M9 2H15L16 6L14 8H10L8 6Z" fillRule="evenodd" />
    </g>
    <ellipse
      transform="rotate(0 12 12)"
      cx="12"
      cy="12"
      rx="5"
      ry="5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
    />
  </g>,
);
export const PanelLeft = icon(
  <g fill="currentColor" color="currentColor">
    <path
      d="M1 3H13V21H5L1 17ZM15 3H23V21H15ZM19 7L16 12L19 17L22 12Z"
      fillRule="evenodd"
    />
  </g>,
);
export const Plus = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(0.0 12 12)">
      <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(90.0 12 12)">
      <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(180.0 12 12)">
      <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(270.0 12 12)">
      <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
    </g>
    <path d="M12 11L13 12L12 13L11 12Z" fillRule="evenodd" />
  </g>,
);
export const Play = icon(
  <g fill="currentColor" color="currentColor">
    <path d="M4 2L21 12L4 22V15L10 12L4 9Z" fillRule="evenodd" />
    <path d="M3 10L7 12L3 14Z" fillRule="evenodd" />
  </g>,
);
export const Pause = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(0.0 12 12)">
      <path d="M4 3H10V17L6 21H4Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(180.0 12 12)">
      <path d="M4 3H10V17L6 21H4Z" fillRule="evenodd" />
    </g>
  </g>,
);
export const SkipBack = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(180 12 12)">
      <path d="M2 4L13 12L2 20ZM14 4H21V16L17 20H14Z" fillRule="evenodd" />
    </g>
  </g>,
);
export const SkipForward = icon(
  <g fill="currentColor" color="currentColor">
    <path d="M2 4L13 12L2 20ZM14 4H21V16L17 20H14Z" fillRule="evenodd" />
  </g>,
);
export const Volume2 = icon(
  <g fill="currentColor" color="currentColor">
    <path
      d="M1 9H5L12 3V21L5 15H1ZM14 8Q21 12 14 16V13L15 12L14 11ZM17 4Q29 12 17 20L16 18Q25 12 16 6Z"
      fillRule="evenodd"
    />
  </g>,
);
export const Repeat = icon(
  <g fill="currentColor" color="currentColor">
    <g transform="rotate(0.0 12 12)">
      <path d="M2 13V9L6 5H14V2L21 7L14 12V9H7L5 11V13Z" fillRule="evenodd" />
    </g>
    <g transform="rotate(180.0 12 12)">
      <path d="M2 13V9L6 5H14V2L21 7L14 12V9H7L5 11V13Z" fillRule="evenodd" />
    </g>
  </g>,
);
export const Heart = icon(
  <g fill="currentColor" color="currentColor">
    <path
      d="M12 22L2 12V6L5.5 2.5H9L12 6L15 2.5H18.5L22 6V12ZM12 7Q11 11 7 12Q11 13 12 17Q13 13 17 12Q13 11 12 7"
      fillRule="evenodd"
    />
  </g>,
);
