# Beginner's Guide: How to Push Code to GitHub

This guide explains how Git and GitHub work in plain English, plus the exact commands to push this project and any future updates.

---

## 1. The 30-Second Mental Model

- **Git** runs on your computer and saves snapshots (called **commits**) of your project folder.
- **GitHub** is the website that stores a copy of those snapshots online so you have a backup and can download the code on your Fedora PC.

Pushing code is always **3 steps** (like packing and mailing a box):
1. `git add .` — Put your updated files into the box (staging).
2. `git commit -m "Your message"` — Tape the box shut and write a label on it.
3. `git push` — Ship the box to GitHub.

---

## 2. One-Time Setup: Creating the GitHub Repo & First Push

Because `https://github.com/Abaymelethil/smooth-window-swipe` must exist on GitHub before you can push to it:

1. Open [https://github.com/new](https://github.com/new) in your browser (signed in as **Abaymelethil**).
2. Set **Repository name** to: `smooth-window-swipe`
3. Choose **Public** or **Private**.
4. **Important:** Leave **Add a README file**, **Add .gitignore**, and **Choose a license** empty/unchecked (we already have those files locally; leaving them unchecked avoids conflicts).
5. Click **Create repository**.

### Push this already-prepared folder

This folder has already been initialized with Git, committed, and linked to `origin`. Open PowerShell and run:

```powershell
cd "C:\Users\lenovo\Documents\PC\Projects\Apps\fedora three fing"
git push -u origin main
```

> If a Windows login window pops up, choose **Sign in with your browser** and authorize Git Credential Manager.

### (Reference) How to do the first push on any brand-new project folder

If you ever start from scratch on another folder that has no `.git` yet:

```powershell
cd "C:\path\to\your\project-folder"
git init -b main
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git
git push -u origin main
```

---

## 3. Daily Workflow: Pushing Future Updates

Whenever you edit and test new code in `fedora three fing`, you only need these commands:

```powershell
# 1. Go into the project folder
cd "C:\Users\lenovo\Documents\PC\Projects\Apps\fedora three fing"

# 2. (Optional) See which files changed
git status

# 3. Stage all modified/new files
git add .

# 4. Save a snapshot with a short description of what changed
git commit -m "Describe what you updated and tested"

# 5. Upload the snapshot to GitHub
git push
```

That's it! You only ever run `git init`, `git remote add`, and `-u origin main` **once** per project. After that, it's always `git add .` -> `git commit -m "..."` -> `git push`.

---

## 4. Downloading Your Updates on Fedora

On your Fedora machine:

- **First time:**
  ```bash
  git clone https://github.com/Abaymelethil/smooth-window-swipe.git
  cd smooth-window-swipe
  chmod +x install.sh
  ./install.sh
  ```
- **Later, when you pushed new updates from Windows:**
  ```bash
  cd smooth-window-swipe
  git pull
  ./install.sh
  ```
  Then log out and log back in (required on Wayland for GNOME Shell to reload updated extension JS).

---

## 5. Common Beginner Issues & Fixes

- **`remote: Repository not found`**
  You haven't created `smooth-window-swipe` on GitHub yet, or the repo name/username doesn't match. Check `git remote -v`.
- **`nothing to commit, working tree clean`**
  Either you haven't saved any changes to tracked files, or the file you edited is ignored in `.gitignore` (for example, `smooth-window-swipe@abayV1/` and `gschemas.compiled` are intentionally ignored).
- **`rejected ... fetch first`**
  GitHub has a commit that your local computer doesn't (for example, if you edited a file directly on github.com). Run:
  ```powershell
  git pull --rebase origin main
  git push
  ```
- **Wrong folder / seeing other apps in `git status`**
  Make sure your terminal is inside `fedora three fing` before running Git commands. You can verify the active repository root anytime with:
  ```powershell
  git rev-parse --show-toplevel
  ```
