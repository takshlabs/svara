import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";

// Seed browser fixtures explicitly. The application never creates these rows.
export function seedSampleFixture(folder) {
  const library = new Library(folder);
  const { tracks, lists } = demo();
  library.atomic(() => {
    for (const track of tracks) library.save(track);
    for (const list of lists) library.saveList({ ...list, demo: false });
  });
  library.db.close();
}
