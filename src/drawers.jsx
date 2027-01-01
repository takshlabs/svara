import { useEffect, useRef, useState } from "react";
import { GripVertical, Disc3, X, Upload } from "lucide-react";
import {
  Button,
  Track,
  droppedTracks,
  hasTracks,
  noteDrop,
  useTouchReorder,
  time,
  total,
  useApp,
} from "./common";

export function Drawer({ title, children, ...props }) {
  const { setDrawer, modal } = useApp();
  useEffect(() => {
    function escape(event) {
      if (
        event.key === "Escape" &&
        !modal &&
        !event.defaultPrevented &&
        !document.querySelector(".studio-menu")
      ) {
        event.preventDefault();
        setDrawer(null);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [modal, setDrawer]);
  return (
    <aside className="workspace-drawer" aria-label={title} {...props}>
      <header>
        <h2>{title}</h2>
        <Button icon={X} label="Close" onClick={() => setDrawer(null)} />
      </header>
      {children}
    </aside>
  );
}

export function Queue() {
  const {
    queueTracks,
    setQueueIds,
    queueNext,
    playQueued,
    selected,
    setModal,
    customQueue,
  } = useApp();
  const [limit, setLimit] = useState(50);
  const dragFrom = useRef(null);
  const [target, setTarget] = useState(null);
  const ids = () => queueTracks.map((t) => t.id);
  const touchReorder = useTouchReorder(move);
  function move(from, to) {
    if (from === to || to < 0 || to >= queueTracks.length) return;
    const order = ids();
    order.splice(to, 0, ...order.splice(from, 1));
    setQueueIds(order);
  }
  function reset() {
    dragFrom.current = null;
    setTarget(null);
  }
  return (
    <Drawer
      title="Queue"
      data-drawer="queue"
      data-drop-zone="queue"
      onDragOver={(event) => {
        if (hasTracks(event) || dragFrom.current !== null)
          event.preventDefault();
      }}
      onDrop={(event) => {
        if (hasTracks(event)) {
          event.preventDefault();
          noteDrop("queue");
          queueNext(droppedTracks(event));
        }
        reset();
      }}
    >
      {selected && (
        <div className="queue-current">
          <small>Current track</small>
          <div>
            <Track t={selected} />
          </div>
        </div>
      )}
      <div className="queue-info">
        <strong>Up Next</strong>
        <small aria-live="polite">
          {queueTracks.length} {queueTracks.length === 1 ? "track" : "tracks"} ·{" "}
          {total(queueTracks)}
        </small>
      </div>
      <div className="queue-scroll">
        {queueTracks.length ? (
          <ol className="queue-list" data-reorder-list>
            {queueTracks.slice(0, limit).map((track, index) => (
              <li
                key={index}
                data-reorder-index={index}
                data-target={target === index || undefined}
                onDragOver={(event) => {
                  if (dragFrom.current !== null) {
                    event.preventDefault();
                    setTarget(index);
                  }
                }}
                onDrop={(event) => {
                  if (dragFrom.current === null) return;
                  event.preventDefault();
                  move(dragFrom.current, index);
                  reset();
                }}
              >
                <button
                  className="queue-grip"
                  {...touchReorder}
                  aria-label={"Reorder " + track.title}
                  title="Drag or use the up and down arrow keys"
                  draggable
                  onDragStart={(event) => {
                    dragFrom.current = index;
                    event.dataTransfer.setData("text/plain", track.title);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={reset}
                  onKeyDown={(event) => {
                    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
                    event.preventDefault();
                    const down = event.key === "ArrowDown";
                    const row = event.currentTarget.parentElement;
                    (down ? row.nextElementSibling : row.previousElementSibling)
                      ?.querySelector(".queue-grip")
                      .focus();
                    move(index, index + (down ? 1 : -1));
                  }}
                >
                  <GripVertical size={15} />
                </button>
                <button
                  className="queue-play"
                  data-track-id={track.id}
                  onClick={() => playQueued(index)}
                  aria-label={"Play " + track.title}
                >
                  <Track t={track} />
                  <small>{time(track.duration || 0)}</small>
                </button>
                <Button
                  icon={X}
                  size={14}
                  label={"Remove " + track.title + " from queue"}
                  onClick={() =>
                    setQueueIds(ids().filter((_, i) => i !== index))
                  }
                />
              </li>
            ))}
          </ol>
        ) : (
          <p>Drag tracks here or press Q to play them next.</p>
        )}
        {limit < queueTracks.length && (
          <Button onClick={() => setLimit(limit + 50)}>Show more tracks</Button>
        )}
      </div>
      <div className="queue-actions">
        {customQueue && (
          <button onClick={() => setQueueIds(null)}>Follow current view</button>
        )}
        <Button
          className="primary"
          icon={Disc3}
          disabled={!queueTracks.length}
          onClick={() => setModal({ type: "create", kind: "set", ids: ids() })}
        >
          Save queue as DJ set
        </Button>
      </div>
    </Drawer>
  );
}

export function FileDrop() {
  const { upload, modal, busy, notify } = useApp();
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    function reset() {
      depth.current = 0;
      setOver(false);
    }
    function handle(event) {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "drop") {
        reset();
        if (modal || busy)
          notify("Finish the current task before you import files.");
        else upload([...event.dataTransfer.files]);
      } else if (event.type === "dragleave") {
        if (--depth.current <= 0) reset();
      } else {
        if (event.type === "dragenter") depth.current++;
        setOver(true);
      }
    }
    const events = ["dragenter", "dragover", "dragleave", "drop"];
    events.forEach((type) => window.addEventListener(type, handle, true));
    window.addEventListener("dragend", reset);
    return () => {
      events.forEach((type) => window.removeEventListener(type, handle, true));
      window.removeEventListener("dragend", reset);
    };
  }, [upload, modal, busy, notify]);
  return (
    over && (
      <div className="file-drop-overlay" role="status">
        <Upload size={32} />
        <strong>Drop to ingest into Srāva</strong>
        <span>FLAC · WAV · AIFF · ALAC · MP3 · M4A · OGG · XML</span>
      </div>
    )
  );
}
