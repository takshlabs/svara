import {
  Children,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export function SelectMenu({
  children,
  value,
  defaultValue,
  onValueChange,
  notifyOnReselect = false,
  name,
  disabled = false,
  className = "",
  "aria-label": label,
}) {
  const id = useId();
  const trigger = useRef(null);
  const menu = useRef(null);
  const search = useRef({ text: "", time: 0 });
  const [localValue, setLocalValue] = useState(defaultValue);
  const [active, setActive] = useState(-1);
  const options = Children.toArray(children)
    .filter(isValidElement)
    .map(({ props }) => ({
      value: String(props.value ?? props.children),
      text: props.children,
    }));
  const selected = Math.max(
    0,
    options.findIndex((item) => item.value === String(value ?? localValue)),
  );
  const current = options[selected];
  const open = active !== -1 && !disabled && Boolean(current);
  const highlighted = Math.min(active, options.length - 1);

  function close() {
    setActive(-1);
    search.current = { text: "", time: 0 };
  }

  function choose(index) {
    const next = options[index].value;
    if (value === undefined) setLocalValue(next);
    close();
    if (notifyOnReselect || next !== current.value) onValueChange?.(next);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current;
    const list = menu.current;
    // Keep the menu above dialog boundaries and scrolling panels.
    list.showPopover?.();
    function position(event) {
      if (event?.target === list) return;
      const box = button.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= window.innerHeight) {
        close();
        return;
      }
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < Math.min(260, list.scrollHeight + 2) && above > below;
      list.style.maxHeight = Math.min(260, up ? above : below) + "px";
      list.style.minWidth = Math.min(box.width, window.innerWidth - 16) + "px";
      list.style.left =
        Math.max(
          8,
          Math.min(box.left, window.innerWidth - list.offsetWidth - 8),
        ) + "px";
      list.style.top =
        (up ? box.top - list.offsetHeight - 4 : box.bottom + 4) + "px";
    }
    function dismiss(event) {
      if (!button.contains(event.target) && !list.contains(event.target))
        close();
    }
    position();
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const list = menu.current;
    const option = list.children[highlighted];
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (
      option.offsetTop + option.offsetHeight >
      list.scrollTop + list.clientHeight
    ) {
      list.scrollTop =
        option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }, [open, highlighted]);

  function keyDown(event) {
    const { key } = event;
    if (key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
      event.preventDefault();
      const from = open ? highlighted : selected;
      const next =
        key === "Home"
          ? 0
          : key === "End"
            ? options.length - 1
            : Math.max(
                0,
                Math.min(
                  options.length - 1,
                  from + (key === "ArrowDown" ? 1 : -1),
                ),
              );
      setActive(open || key === "Home" || key === "End" ? next : selected);
    } else if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (open) choose(highlighted);
      else setActive(selected);
    } else if (
      key.length === 1 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      const now = performance.now();
      const letter = key.toLocaleLowerCase();
      const previous = search.current;
      const text = now - previous.time < 650 ? previous.text + letter : letter;
      const prefix = [...text].every((char) => char === letter) ? letter : text;
      const from =
        (open ? highlighted : selected) + (prefix.length === 1 ? 1 : 0);
      search.current = { text, time: now };
      event.preventDefault();
      for (let i = 0; i < options.length; i++) {
        const index = (from + i) % options.length;
        const content = Children.toArray(options[index].text)
          .join("")
          .toLocaleLowerCase();
        if (content.startsWith(prefix)) {
          setActive(index);
          break;
        }
      }
    }
  }

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        className={`select-trigger ${className}`}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id + "-list" : undefined}
        aria-activedescendant={open ? id + "-" + highlighted : undefined}
        disabled={disabled || !current}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          if (open) close();
          else setActive(selected);
        }}
        onKeyDown={keyDown}
        onBlur={close}
      >
        <span>{current?.text}</span>
        <ChevronDown size={14} />
      </button>
      {name && (
        <input
          type="hidden"
          name={name}
          value={current?.value ?? ""}
          disabled={disabled || !current}
        />
      )}
      {open &&
        createPortal(
          <div
            ref={menu}
            className="select-menu"
            id={id + "-list"}
            popover="manual"
            role="listbox"
            aria-label={label}
            aria-labelledby={label ? undefined : id}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => (
              <div
                key={index}
                id={id + "-" + index}
                role="option"
                aria-selected={index === selected}
                data-highlighted={index === highlighted}
                onClick={() => choose(index)}
              >
                <span>{option.text}</span>
                {index === selected && <Check size={14} />}
              </div>
            ))}
          </div>,
          trigger.current.closest("dialog") || document.body,
        )}
    </>
  );
}
