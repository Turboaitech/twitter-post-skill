---
name: twitter-post
description: Post a tweet with optional video/image attachment using OpenClaw browser automation and CDP. Use when user wants to post to Twitter/X.
allowed-tools: Bash, Read, mcp__playwright__browser_navigate, mcp__playwright__browser_snapshot, mcp__playwright__browser_click, mcp__playwright__browser_type, mcp__playwright__browser_wait_for, mcp__playwright__browser_take_screenshot
---

# Twitter Post Skill

Post tweets (with optional video/image) to Twitter/X using OpenClaw browser automation.

## Prerequisites

- OpenClaw browser running with a profile logged into Twitter
- CDP endpoint available (default: `http://127.0.0.1:18792`)
- Node.js installed

## Instructions

### Step 1: Navigate to Tweet Composer

```
browser navigate https://x.com/compose/post
```

Wait 4 seconds for the page to load, then take a snapshot to confirm the compose dialog is open.

### Step 2: Upload Media (if provided)

**IMPORTANT: Do NOT use browser file_upload or click the media button.** Twitter hides the file input — you MUST use CDP `DOM.setFileInputFiles` via the helper script.

Run the upload script:
```bash
node /Users/bozhang/twitter-post-skill/upload-media.js "<absolute_path_to_file>"
```

The script connects to the OpenClaw CDP endpoint, finds the hidden `<input type="file">` element, and injects the file path directly.

After running, wait 20-30 seconds for video processing (images are instant). Poll with `browser snapshot` until you see:
- `"Uploaded (100%)"` in the status
- `button "Edit media"` visible
- `button "Post"` is NOT disabled

### Step 3: Type Tweet Text

```
browser snapshot  → find the tweet textbox ref
browser click ref=<textbox_ref>
browser type ref=<textbox_ref> text="Your tweet text here"
```

### Step 4: Post

```
browser snapshot  → find the Post button ref
browser click ref=<post_button_ref>
```

Wait 8 seconds, then take a screenshot to confirm the tweet was posted.

## Input Format

User provides:
- **Tweet text** (required): The text content of the tweet
- **Media file** (optional): Absolute path to a video (.mp4) or image (.jpg/.png) file

## Error Handling

| Issue | Solution |
|-------|----------|
| Post button disabled | Video still processing — wait and re-check snapshot |
| Upload script fails "no file input found" | Twitter UI may have changed; try selector `input[type="file"]` without accept filter |
| CDP connection refused | OpenClaw browser not running — ask user to start it |
| Tweet not posted | Take screenshot, check for error banners in the compose dialog |
