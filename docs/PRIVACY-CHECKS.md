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
  The self-tests run in their own job, which has no secret and no token. The scan job runs the diff scan (every commit of the PR one by one, with commit
  messages, the PR title and body), the tree scan (every tracked file) and an OCR read of every
  tracked picture.
- **Before a push, on your machine**, once you install the hook. Do not point `core.hooksPath` at
  `.githooks` inside the checkout: git would then run the hook of whichever branch is checked
  out, including a stranger's PR. Copy the reviewed hook, scanner and allowlist to a folder
  outside the checkout and point git there (Git Bash or Linux, from the repository root on a
  reviewed branch such as `main`):

  ```
  mkdir -p "$HOME/.config/ridgeline-hooks"
  cp .githooks/pre-push scripts/leak-scan.py scripts/leak-allowlist.txt "$HOME/.config/ridgeline-hooks/"
  chmod +x "$HOME/.config/ridgeline-hooks/pre-push"
  git config core.hooksPath "$HOME/.config/ridgeline-hooks"
  ```

  The hook runs the scanner copy beside itself and stops the push with a message when that copy
  or the allowlist is missing. Repeat the `cp` after a reviewed change to those files.
  If you have the word list as a file, `export AE_LEAK_DENYLIST_FILE=/path/to/list` first.
- **Before a release**, by the release job (commands below).

On a PR, the scanner and allowlist used for the verdict are the ones on the base commit, so a PR
cannot swap in a weaker scanner or a longer allowlist unseen. That is not the whole story: a
one-off inline marker (`leak-scan: allow=<class> reason="..."`) in a changed file clears soft
hits (never secrets, private keys or word list hits) without any approval. The scan prints each
new marker so a reviewer sees it.

A PR that changes the scanner, the allowlist, the tests or the workflow stays red unless the
label `leak-allowlist-approved` was put on by an approver: a login listed in the repository
variable `PRIVACY_APPROVERS`, or the repository owner when that variable is empty. Once the label
is valid for the current head commit, the scan uses the head's scanner and allowlist, so an
approved exception can turn the PR green. Pushing again voids the label: put it on again after
each push. The very first PR, when the base has no scanner yet, needs no approval (the run says
so) and uses its own scanner.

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
  together; a secret without a matching hash fails the scan. A variable without its secret, on
  a push or a same-repository PR, also fails (the secret was lost).
- Build both: `base64 -w0 list.txt` and `sha256sum list.txt`.
- A fork PR, a Dependabot PR or a repository with neither the secret nor the variable runs the
  built-in rules only; the log says so.
- Hits print as a count per class, never the path or line. Word list hits found in a picture
  by OCR count the same way. A file whose name holds a word list entry shows as
  `<path withheld>` in every line about it, without a line number. For local use only,
  `--show-denylist-locations` prints them; it refuses to run when `CI` is set.

## Release job

The `scan` job of `.github/workflows/release.yml` runs these on the files the build made, before
anything is signed or drafted. On a tag the word list is mandatory: `--require` exits 2 when it is
missing. A dry run without the secret uses the built-in rules and warns.

```
export DENYLIST_B64="$WORDLIST_SECRET" DENYLIST_SHA256="$WORDLIST_HASH"
args="--require --denylist-b64-env DENYLIST_B64 --denylist-sha256-env DENYLIST_SHA256 --denylist-missing fail"
python3 scripts/leak-scan.py $args tree --ref HEAD
python3 scripts/leak-scan.py $args text notes.md
python3 scripts/leak-scan.py $args bundle --dist wall/dist --ocr require
python3 scripts/leak-scan.py $args bundle --dist wall/dist --exe path/to/Setup.exe --ocr off --require-7z --report report.txt
```

The first three must be clean. The last one always exits 1: library code inside the program and
Microsoft's WebView2 setup match four generic rules. The job lets these pass, inside the installer
only: `email address` and `cloud-id guid` are only counted; `secret bearer` and `secret assignment`
have a reviewed ceiling each, `MAX_SECRET_BEARER` and `MAX_SECRET_ASSIGNMENT` in `release.yml`. A word
list hit, a hit of any other rule, or a count over a ceiling stops the release. So an address or an id
that is only in the program, and in neither the source nor the web files, does not stop it. A word
list entry of three letters can match by chance in compressed data.

The job's log is public and shows rule names and counts only. To see where a hit is, run the same
command locally and read `report.txt`; never paste it into an issue. Raise a ceiling only when every
match in that report is library text. When the scan does not pass, the run's files are deleted.

`bundle` needs `--dist`. Tauri stores the web files brotli-compressed inside the exe, so a string
scan of the exe alone cannot see them; the built folder is scanned file by file with every
rule (no file in it counts as generated), and the exe is scanned for its ASCII and UTF-16
strings and, with 7z, unpacked. Without a readable `wall/dist` the command exits 2. With
`--require-7z`, a 7z that fails, times out or unpacks no files also exits 2; without it that is
a notice. The build runner's own user and build folders are allowed
inside the installer only.

Exit codes: 0 clean, 1 hits, 2 the scan itself failed (treat as not clean).

## Limits

- Patterns miss formats nobody wrote a rule for. The word list only knows words someone added.
- Prose about a person, a place described in words, or a screenshot of one is not found.
- A secret that is split, encoded, compressed or typed into a picture in an unreadable font
  slips through. OCR misreads text.
- Installer content is read only when 7z can unpack it (`--require-7z` makes a failure exit 2).
  Files stored brotli-compressed inside the app binary itself are not read; the build output
  folder is scanned in their place.
- A hash entry in the allowlist of a short or guessable value can be reversed by trying
  candidates.
- Pictures in heic, heif and avif are checked for metadata only; OCR cannot read them and the
  run warns with a count.
- A workflow file in a PR runs from the PR itself; protect `.github/workflows/privacy.yml` and the
  scanner with a ruleset or code owner review.
- Anything pushed before the check runs (a direct push to `main`, a forgotten hook) is already
  public. Rotate a leaked secret; deleting the commit does not unpublish it.

A pass is not a guarantee. It is one layer; review changes with the same question in mind.
