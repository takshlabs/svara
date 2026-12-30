// Edition 03 monoline icons. The compact paths simplify the smallest controls.
function SravaIcon({
  name,
  size = 24,
  opticalGrid = 24,
  active = false,
  strokeWidth,
  className = '',
  title,
  ...props
}) {
  const isCompact = opticalGrid === 16;
  const sw = strokeWidth ?? (isCompact ? 1.25 : 1.5);
  const strokeProps = {
    stroke: 'currentColor',
    strokeWidth: sw,
    strokeLinecap: 'square',
    strokeLinejoin: 'miter',
    fill: 'none',
  };

  const renderGlyph = () => {
    switch (name) {
      case 'library':
        // Leaning vinyl spines on shelf (replaces window grid)
        return isCompact ? (
          <>
            <line x1="5" y1="4" x2="5" y2="20" {...strokeProps} />
            <line x1="9.5" y1="4" x2="9.5" y2="20" {...strokeProps} />
            <line x1="14" y1="5" x2="19.5" y2="19.5" {...strokeProps} />
            <line x1="3" y1="20" x2="21" y2="20" {...strokeProps} />
          </>
        ) : (
          <>
            <rect x="4" y="4" width="3.5" height="16" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <rect x="9.5" y="4" width="3.5" height="16" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <path d="M15 5.2L18.4 4L21.5 18.8L18.1 20Z" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <line x1="3" y1="20" x2="21.5" y2="20" {...strokeProps} />
          </>
        );

      case 'heart':
        // 45° chamfered bottom facets, zero inner sparkle
        return (
          <path
            d="M12 20L4 12V7L7 4H10L12 6.2L14 4H17L20 7V12L12 20Z"
            {...strokeProps}
            fill={active ? 'currentColor' : 'none'}
          />
        );

      case 'set':
        // Three precision stacked horizontal/diamond plates
        return isCompact ? (
          <>
            <path d="M12 4L20 8L12 12L4 8Z" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <path d="M4 13L12 17L20 13" {...strokeProps} />
            <path d="M4 17L12 21L20 17" {...strokeProps} />
          </>
        ) : (
          <>
            <path d="M12 3.5L20.5 7.5L12 11.5L3.5 7.5Z" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <path d="M3.5 12L12 16L20.5 12" {...strokeProps} />
            <path d="M3.5 16.5L12 20.5L20.5 16.5" {...strokeProps} />
          </>
        );

      case 'search':
        // Open lens, zero center star cutout
        return (
          <>
            <circle cx="10.5" cy="10.5" r={isCompact ? 6 : 6.5} {...strokeProps} />
            <line x1="15.3" y1="15.3" x2="20" y2="20" {...strokeProps} />
          </>
        );

      case 'add':
        // Crisp single geometric plus (+)
        return (
          <>
            <line x1="12" y1="4.5" x2="12" y2="19.5" {...strokeProps} />
            <line x1="4.5" y1="12" x2="19.5" y2="12" {...strokeProps} />
          </>
        );

      case 'check':
        return <polyline points="4.5,12.5 9.5,17.5 19.5,6.5" {...strokeProps} />;

      case 'play':
        // +6% optical right shift inside 24x24 frame (center of mass at x=12 -> shifted ~+1.44px)
        return (
          <polygon
            points="7.8,4.5 19.6,12 7.8,19.5"
            {...strokeProps}
            fill={active ? 'currentColor' : 'none'}
          />
        );

      case 'pause':
        return (
          <>
            <rect x="6" y="4.5" width="4" height="15" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <rect x="14" y="4.5" width="4" height="15" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
          </>
        );

      case 'next':
        return (
          <>
            <polygon
              points="5,5 15,12 5,19"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
            <line x1="18.5" y1="5" x2="18.5" y2="19" {...strokeProps} />
          </>
        );

      case 'previous':
        return (
          <>
            <polygon
              points="19,5 9,12 19,19"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
            <line x1="5.5" y1="5" x2="5.5" y2="19" {...strokeProps} />
          </>
        );

      case 'sort':
        return (
          <>
            <line x1="4" y1="6.5" x2="20" y2="6.5" {...strokeProps} />
            <line x1="4" y1="12" x2="14.5" y2="12" {...strokeProps} />
            <line x1="4" y1="17.5" x2="9" y2="17.5" {...strokeProps} />
          </>
        );

      case 'up':
        return (
          <>
            <line x1="12" y1="19.5" x2="12" y2="5.5" {...strokeProps} />
            <polyline points="6,11.5 12,5 18,11.5" {...strokeProps} />
          </>
        );

      case 'down':
        return (
          <>
            <line x1="12" y1="4.5" x2="12" y2="18.5" {...strokeProps} />
            <polyline points="6,12.5 12,19 18,12.5" {...strokeProps} />
          </>
        );

      case 'filter':
        return (
          <>
            <line x1="4" y1="8" x2="20" y2="8" {...strokeProps} />
            <rect x="7" y="5.5" width="4" height="5" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={sw} />
            <line x1="4" y1="16" x2="20" y2="16" {...strokeProps} />
            <rect x="13" y="13.5" width="4" height="5" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={sw} />
          </>
        );

      case 'close':
        return (
          <>
            <line x1="5.5" y1="5.5" x2="18.5" y2="18.5" {...strokeProps} />
            <line x1="18.5" y1="5.5" x2="5.5" y2="18.5" {...strokeProps} />
          </>
        );

      case 'cue':
        // Sharp triangular pennant on vertical mast, zero sparkle cutout
        return (
          <>
            <line x1="6.5" y1="4" x2="6.5" y2="20" {...strokeProps} />
            <polygon
              points="6.5,4.5 19,9 6.5,13.5"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
          </>
        );

      case 'compare':
        return (
          <>
            <circle cx="9.25" cy="12" r="5.5" {...strokeProps} />
            <circle cx="14.75" cy="12" r="5.5" {...strokeProps} />
          </>
        );

      case 'wave':
        // 5 axis-snapped vertical bars (3 simplified on 16px grid)
        return isCompact ? (
          <>
            <line x1="6" y1="9" x2="6" y2="15" {...strokeProps} />
            <line x1="12" y1="4" x2="12" y2="20" {...strokeProps} />
            <line x1="18" y1="8" x2="18" y2="16" {...strokeProps} />
          </>
        ) : (
          <>
            <line x1="4" y1="10" x2="4" y2="14" {...strokeProps} />
            <line x1="8" y1="6.5" x2="8" y2="17.5" {...strokeProps} />
            <line x1="12" y1="3.5" x2="12" y2="20.5" {...strokeProps} />
            <line x1="16" y1="7" x2="16" y2="17" {...strokeProps} />
            <line x1="20" y1="10" x2="20" y2="14" {...strokeProps} />
          </>
        );

      case 'folder':
        return (
          <path
            d="M3.5 6H9.5L11.5 8.5H20.5V18.5H3.5Z"
            {...strokeProps}
            fill={active ? 'currentColor' : 'none'}
          />
        );

      case 'grip':
        // 6 crisp pixel-snapped squares (2x3)
        return (
          <>
            {[8, 16].map((cx) =>
              [6, 12, 18].map((cy) => (
                <rect
                  key={`${cx}-${cy}`}
                  x={cx - 1.3}
                  y={cy - 1.3}
                  width="2.6"
                  height="2.6"
                  fill="currentColor"
                />
              ))
            )}
          </>
        );

      case 'alert':
        return (
          <>
            <polygon points="12,4 21,19.5 3,19.5" {...strokeProps} />
            <line x1="12" y1="9.5" x2="12" y2="14" {...strokeProps} />
            <rect x="11" y="16" width="2" height="2" fill="currentColor" />
          </>
        );

      case 'orbit':
        return (
          <>
            <circle cx="12" cy="12" r="3.2" {...strokeProps} fill={active ? 'currentColor' : 'none'} />
            <ellipse
              cx="12"
              cy="12"
              rx="9.5"
              ry="4.2"
              transform="rotate(-28 12 12)"
              {...strokeProps}
            />
          </>
        );

      case 'energy':
        // Stepped vertical meter / pulse tick (retired snowflake burst)
        return isCompact ? (
          <>
            <line x1="5" y1="19" x2="5" y2="14" {...strokeProps} />
            <line x1="10" y1="19" x2="10" y2="10" {...strokeProps} />
            <line x1="15" y1="19" x2="15" y2="5" {...strokeProps} />
            <line x1="20" y1="19" x2="20" y2="12" {...strokeProps} />
          </>
        ) : (
          <>
            <line x1="4.5" y1="19" x2="4.5" y2="14.5" {...strokeProps} />
            <line x1="9.5" y1="19" x2="9.5" y2="9.5" {...strokeProps} />
            <line x1="14.5" y1="19" x2="14.5" y2="4.5" {...strokeProps} />
            <line x1="19.5" y1="19" x2="19.5" y2="11.5" {...strokeProps} />
            <polyline points="3.5,11 9.5,5.5 14.5,10.5 20.5,4.5" {...strokeProps} />
          </>
        );

      case 'discovery':
        // Precision compass / radar reticle (retired 4-point sparkle)
        return (
          <>
            <circle cx="12" cy="12" r="8.5" {...strokeProps} />
            <polygon
              points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
            {!isCompact && (
              <>
                <line x1="12" y1="3.5" x2="12" y2="5.5" {...strokeProps} />
                <line x1="12" y1="18.5" x2="12" y2="20.5" {...strokeProps} />
              </>
            )}
          </>
        );

      case 'history':
        return (
          <>
            <circle cx="12" cy="12" r="8.5" {...strokeProps} />
            <polyline points="12,7 12,12 16,14.5" {...strokeProps} />
          </>
        );

      case 'volume':
        return (
          <>
            <polygon
              points="4,9.5 8.5,9.5 13,5.5 13,18.5 8.5,14.5 4,14.5"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
            <path d="M16.5 9C17.8 10.5 17.8 13.5 16.5 15" {...strokeProps} />
            {!isCompact && <path d="M19.2 6.5C21.5 9.3 21.5 14.7 19.2 17.5" {...strokeProps} />}
          </>
        );

      case 'more':
        // 3 crisp pixel-snapped squares (retired 4-point star dots)
        return (
          <>
            <rect x="4" y="10.5" width="3" height="3" fill="currentColor" />
            <rect x="10.5" y="10.5" width="3" height="3" fill="currentColor" />
            <rect x="17" y="10.5" width="3" height="3" fill="currentColor" />
          </>
        );

      case 'settings':
        // Machined hexagonal nut with clean central bore
        return (
          <>
            <polygon
              points="12,3.5 19.5,7.8 19.5,16.2 12,20.5 4.5,16.2 4.5,7.8"
              {...strokeProps}
              fill={active ? 'currentColor' : 'none'}
            />
            <circle
              cx="12"
              cy="12"
              r="3.2"
              stroke={active ? '#0B0C10' : 'currentColor'}
              strokeWidth={sw}
              fill="none"
            />
          </>
        );

      case 'mix':
        return (
          <>
            <polyline points="4,7 9,7 15,17 20,17" {...strokeProps} />
            <polyline points="17.5,14.5 20,17 17.5,19.5" {...strokeProps} />
            <polyline points="4,17 9,17 11,13.5" {...strokeProps} />
            <polyline points="13,10.5 15,7 20,7" {...strokeProps} />
            <polyline points="17.5,4.5 20,7 17.5,9.5" {...strokeProps} />
          </>
        );

      case 'loop':
        return (
          <>
            <polyline points="4,11 4,7 19,7" {...strokeProps} />
            <polyline points="16.5,4.5 19.5,7 16.5,9.5" {...strokeProps} />
            <polyline points="20,13 20,17 5,17" {...strokeProps} />
            <polyline points="7.5,14.5 4.5,17 7.5,19.5" {...strokeProps} />
          </>
        );

      case 'panel':
        // 70/30 inspector split frame (removed inner diamond cutout)
        return (
          <>
            <rect x="3" y="5" width="18" height="14" {...strokeProps} />
            <line x1="15.5" y1="5" x2="15.5" y2="19" {...strokeProps} />
            {active && <rect x="15.5" y="5" width="5.5" height="14" fill="currentColor" />}
          </>
        );

      case 'disc':
        // Vinyl groove ring + center spindle hole (no star!)
        return (
          <>
            <circle cx="12" cy="12" r="8.5" {...strokeProps} />
            {!isCompact && (
              <path d="M7.5 12C7.5 9.5 9.5 7.5 12 7.5" {...strokeProps} strokeOpacity={0.7} />
            )}
            <circle cx="12" cy="12" r="2.2" {...strokeProps} fill={active ? '#FF6B47' : 'none'} />
          </>
        );
    }
  };

  return (
    <svg
      {...props}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      {renderGlyph()}
    </svg>
  );
};


function icon(name, active = false) {
  return function BrandIcon({ size = 20, ...props }) {
    return <SravaIcon name={name} size={size} opticalGrid={size <= 16 ? 16 : 24} active={active} {...props} />;
  };
}
export const LibraryBig = icon("library");
export const ChartScatter = icon("discovery");
export const History = icon("history");
export const Search = icon("search");
export const Settings = icon("settings");
export const PanelLeft = icon("panel");
export const Play = icon("play", true);
export const Pause = icon("pause", true);
export const SkipBack = icon("previous", true);
export const SkipForward = icon("next", true);
export const Volume2 = icon("volume");
export const Repeat = icon("loop");
export const Heart = icon("heart");
export const Check = icon("check");
export const Compare = icon("compare");
export const Flag = icon("cue");
export const Waypoints = icon("orbit");
export const ArrowDown = icon("down");
export const Zap = icon("energy");
export const SlidersHorizontal = icon("filter");
export const FolderOpen = icon("folder");
export const GripVertical = icon("grip");
export const TriangleAlert = icon("alert");
export const Shuffle = icon("mix");
export const MoreHorizontal = icon("more");
export const ArrowUp = icon("up");
export const ArrowUpDown = icon("sort");
export const AudioLines = icon("wave");
export const Plus = icon("add");
export const X = icon("close");
export const Disc3 = icon("disc");
export const ListMusic = icon("set");
export const Folder = FolderOpen;
export const PanelRight = PanelLeft;
export function CueAdd(props) {
  return <Flag {...props} />;
}
