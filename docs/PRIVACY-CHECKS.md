# Privacy checks

This repository is public. An automated gate stops sensitive material from reaching it or a
release. The scanner is `scripts/leak-scan.py`, a copy of the Apache-2.0 scanner published at
https://github.com/analyticendeavors/omnigent-ae-public (licence text in
`scripts/LICENSE-leak-scan.txt`), with the changes listed at the top of the file.

## What is checked

Each hit prints as `path:line: class rule`. The matched value is never printed.

- **secret, private-key**: cloud and API keys, tokens, bearer values, private key headers
- **email, commit-identity**: addresses in text and file names; commit author and committer addresses
- **home-path**: `/home/name`, `/Users/name`, `C:\Users\name`
- **lan-ip, tailnet-ip, tailnet-host**: private and 100.64.0.0/10 addresses, `.ts.net` hosts
- **azure-endpoint, cloud-id, internal-host**: tenant and vault hosts, GUIDs, `.local` and `.lan` names
- **media-metadata, media-text**: image metadata (EXIF, text chunks); words read from a picture by OCR, every frame of an animated GIF or WebP
- **binary**: a binary file that is not an image, font or other known safe type
- **denylist, path-name**: the private word list (see below), in text, file names and commit identities

Public (non-private) IP addresses only print a warning.

## When it runs

- **Every pull request** (no path filter) and every push to `main`: `.github/workflows/privacy.yml`.
  It runs the self-tests, the diff scan (every commit of the PR one by one, with commit
  messages, the PR title and body), the tree scan (every tracked file) and an OCR read of every
  tracked picture.
- **Before a push, on your machine**, once you turn the hook on:
  `git config core.hooksPath .githooks`. The hook runs `scripts/leak-scan.py push`.
  If you have the word list as a file, `export LEAK_DENYLIST_FILE=/path/to/list` first.
- **Before a release**, by the release job (commands below).

On a PR, the scanner and allowlist used for the verdict are the ones on the base commit, so a PR
cannot weaken its own check. A PR that changes the scanner, the allowlist, the tests or the
workflow fails unless the label `leak-allowlist-approved` was put on by a login listed in the
repository variable `PRIVACY_APPROVERS`, after the latest push. Pushing again voids an earlier
approval.

## Clear a false positive

1. Prefer fixing the text: use an example address (`192.0.2.x`, `example.com`, `user@example.com`)
   or a placeholder name.
2. Otherwise add one line to `scripts/leak-allowlist.txt`:
   `<class> sha256:<hex> <path-glob> # reason`. Get the hex with `--hash-hits`:
   `python3 scripts/leak-scan.py --hash-hits tree --ref HEAD`. The hash is of the lower-cased value,
   so the file does not repeat the value. Address and id classes accept a hash only.
3. A one-off line can instead carry a comment `leak-scan: allow=<class> reason="..."`.
4. Open the PR. An approver puts `leak-allowlist-approved` on it.

Secrets, private keys and word list hits can never be allowlisted: change the text.

## The private word list

Names and values that must never appear (people, places, hosts, accounts) are kept out of the
repository. The list is one entry per line (3 characters or more, matched case-insensitively).

- It is stored as the repository secret `AE_LEAK_DENYLIST_B64` (the file, base64 on one line)
  and the repository variable `AE_LEAK_DENYLIST_SHA256` (SHA-256 of the file). Both change
  together; a secret without a matching hash fails the scan.
- Build both: `base64 -w0 list.txt` and `sha256sum list.txt`.
- A fork PR or a repository without the secret runs the built-in rules only; the log says so.
- Hits print as a count per class, never the path or line. For local use only,
  `--show-denylist-locations` prints them; it refuses to run when `CI` is set.

## Release job

Build the app, then run these from the repository root. The word list is mandatory here:
`--require` exits 2 when it is missing.

```
export DENYLIST_B64="$WORDLIST_SECRET" DENYLIST_SHA256="$WORDLIST_HASH"
args="--require --denylist-b64-env DENYLIST_B64 --denylist-sha256-env DENYLIST_SHA256 --denylist-missing fail"
python3 scripts/leak-scan.py $args tree --ref HEAD
python3 scripts/leak-scan.py $args text RELEASE_NOTES.md
python3 scripts/leak-scan.py $args bundle --dist wall/dist --exe path/to/Setup.exe --ocr require --require-7z
python3 scripts/leak-scan.py $args media --ocr require --max-run-frames 4000 -- docs/*.webp
```

`bundle` needs `--dist`. Tauri stores the web files brotli-compressed inside the exe, so a string
scan of the exe alone cannot see them; the built folder is scanned file by file and the exe is
scanned for its ASCII and UTF-16 strings and, with 7z, unpacked. Without a readable `wall/dist`
the command exits 2. The build runner's own user and build folders are allowed
inside the installer only.

Exit codes: 0 clean, 1 hits, 2 the scan itself failed (treat as not clean).

## Limits

- Patterns miss formats nobody wrote a rule for. The word list only knows words someone added.
- Prose about a person, a place described in words, or a screenshot of one is not found.
- A secret that is split, encoded, compressed or typed into a picture in an unreadable font
  slips through. OCR misreads text.
- Compressed content inside an installer is not read (see `bundle` above); only the build
  output folder is.
- A hash entry in the allowlist of a short or guessable value can be reversed by trying
  candidates.
- A workflow file in a PR runs from the PR itself; protect `.github/workflows/privacy.yml` and the
  scanner with a ruleset or code owner review.
- Anything pushed before the check runs (a direct push to `main`, a forgotten hook) is already
  public. Rotate a leaked secret; deleting the commit does not unpublish it.

A pass is not a guarantee. It is one layer; review changes with the same question in mind.
