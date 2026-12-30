#!/bin/sh
# Check the real distribution in isolation with no workspace type resolution.
set -eu
cd "$(dirname "$0")/.."
tsc="$PWD/node_modules/.bin/tsc"
consumer=$(mktemp -d)
trap 'rm -r "$consumer"' EXIT
cp checks/consumer.ts "$consumer/index.ts"
cd "$consumer"
# Use the matching unreleased archives, never the registry's current SDK.
bun -e '
const [browser, core] = process.argv.slice(1)
for (const path of [browser, core]) {
  if (!path?.startsWith("/") || !await Bun.file(path).exists())
    throw Error("Pass absolute paths to the Browser and Core archives")
}
await Bun.write("package.json", JSON.stringify({
  private: true, type: "module",
  dependencies: {"@epicenter/browser": browser, "@epicenter/core": core},
  overrides: {"@epicenter/core": core}
}))
' "${1:?Browser archive}" "${2:?Core archive}"
bun install --ignore-scripts
for mode in esnext nodenext; do
  "$tsc" --pretty false --strict --noEmit --target esnext --module "$mode" index.ts
done
bun --eval '
import { local, read, stringify } from "@epicenter/browser"
const {data:notes} = await local.document("notes").open()
const rows = notes.collection("shopping")
if (rows.set("key",{}).error) throw Error("Edit failed")
if (rows.text("key").insert(0,"Milk and honey").error) throw Error("Edit failed")
if ((await notes.whenSaved()).error) throw Error("Save failed")
if(read(stringify(rows.get("key"))).body!=="Milk and honey") throw Error("Lost edit")
'
