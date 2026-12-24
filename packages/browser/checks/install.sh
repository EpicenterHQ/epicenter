#!/bin/sh
# Check the real distribution in isolation with no workspace type resolution.
set -eu
cd "$(dirname "$0")/.."
tsc="$PWD/node_modules/.bin/tsc"
consumer=$(mktemp -d)
trap 'rm -r "$consumer"' EXIT
cp checks/consumer.ts "$consumer/index.ts"
cd "$consumer"
printf '{"private":true,"type":"module","dependencies":{"@epicenter/browser":"%s"}}' "${1:?absolute archive path or registry version}" > package.json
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
