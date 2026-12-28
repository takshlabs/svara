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

export const Check = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M1 12L5 8L10 13L8 18ZM9 19L11 14L20 4L23 7L12 20Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const X = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <g transform="rotate(45.0 12 12)">
        <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(135.0 12 12)">
        <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(225.0 12 12)">
        <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(315.0 12 12)">
        <path d="M9 1H15V7L12 10L9 7Z" fillRule="evenodd" />
      </g>
    </g>
  </g>,
);

export const Compare = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <ellipse
        transform="rotate(-25 8.5 12)"
        cx="8.5"
        cy="12"
        rx="6.8"
        ry="8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <ellipse
        transform="rotate(25 15.5 12)"
        cx="15.5"
        cy="12"
        rx="6.8"
        ry="8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <g transform="translate(7.0 7.0) scale(0.4166666666666667)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const Flag = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path d="M3 2H6V22H3ZM8 2L22 8L8 14Z" fillRule="evenodd" />
      <g transform="translate(11.0 12.0) scale(0.4166666666666667)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const Disc3 = icon(
  <g transform="translate(0 0) scale(1.0)">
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
      <ellipse
        transform="rotate(0 12 12)"
        cx="12"
        cy="12"
        rx="6.5"
        ry="6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <g transform="translate(5.5 5.5) scale(0.5416666666666666)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const Waypoints = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <ellipse
        transform="rotate(-22 12 12)"
        cx="12"
        cy="12"
        rx="11"
        ry="4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <ellipse
        transform="rotate(0 12 12)"
        cx="12"
        cy="12"
        rx="8"
        ry="8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <g transform="translate(5.5 5.5) scale(0.5416666666666666)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const ArrowDown = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M1 11L12 22L23 11H17L12 16L7 11ZM9 10L12 13L15 10V2H9Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const Zap = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <g transform="rotate(0.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(45.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(90.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(135.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(180.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(225.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(270.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(315.0 12 12)">
        <path d="M10 6L12 0L14 6L12 10Z" fillRule="evenodd" />
      </g>
      <circle cx="12" cy="12" r="2" />
    </g>
  </g>,
);

export const SlidersHorizontal = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <g transform="rotate(0.0 12 12)">
        <path d="M2 6H6L9 3L12 6H22V8H12L9 11L6 8H2Z" fillRule="evenodd" />
      </g>
      <g transform="rotate(180.0 12 12)">
        <path d="M2 6H6L9 3L12 6H22V8H12L9 11L6 8H2Z" fillRule="evenodd" />
      </g>
    </g>
  </g>,
);

export const FolderOpen = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M2 4H10L13 7H22V9H2ZM2 11H22V17L19 20H2ZM14 15L17 17L20 15L17 13Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const GripVertical = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <g transform="translate(4.3 1.2999999999999998) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(4.3 8.3) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(4.3 15.3) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(12.3 1.2999999999999998) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(12.3 8.3) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(12.3 15.3) scale(0.30833333333333335)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const TriangleAlert = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M12 1L23 21H1ZM12 6L10 12L12 15L14 12ZM12 16L10.5 17.5L12 19L13.5 17.5Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const Shuffle = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M1 4H6L16 16V13L23 18L16 23V20H14ZM1 16H5L8 13L10 16L6 20H1ZM11 8L14 4H16V1L23 6L16 11V8L14 11Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const MoreHorizontal = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <g transform="translate(-0.25 7.75) scale(0.3541666666666667)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(7.75 7.75) scale(0.3541666666666667)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
      <g transform="translate(15.75 7.75) scale(0.3541666666666667)">
        <path
          d="M12 1Q13.5 10.5 23 12Q13.5 13.5 12 23Q10.5 13.5 1 12Q10.5 10.5 12 1Z"
          fillRule="evenodd"
        />
      </g>
    </g>
  </g>,
);

export const ArrowUp = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M1 13L12 2L23 13H17L12 8L7 13ZM9 14L12 11L15 14V22H9Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const ArrowUpDown = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M3 4H21L18 8H3ZM3 10H16L13 14H3ZM3 16H11L8 20H3Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const AudioLines = icon(
  <g transform="translate(0 0) scale(1.0)">
    <g fill="currentColor" color="currentColor">
      <path
        d="M1 12L5 6L8 12L5 18ZM8 12L12 1L16 12L12 23ZM16 12L19 6L23 12L19 18Z"
        fillRule="evenodd"
      />
    </g>
  </g>,
);

export const Folder = FolderOpen;
export const PanelRight = PanelLeft;
