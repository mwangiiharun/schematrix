# Schematrix 🚀

Turn your Markdown project plans into Monday.com boards. No fuss, no hassle.

## What's This About?

Ever had a project plan in Markdown and thought "man, I wish this was in Monday.com"? Well, now you can! Schematrix takes your structured Markdown plans (you know, with phases, tasks, tables, all that good stuff) and automatically creates a Monday.com board with everything set up.

## Features

- 📝 **Parse Markdown Plans** - Handles structured project plans with phases, tasks, and metadata
- 🎯 **Auto-Create Boards** - Automatically creates Monday.com boards from your plan structure
- 📊 **Smart Column Detection** - Infers columns from your plan and creates them automatically
- 🔗 **Dependency Inference** - Automatically figures out task dependencies (pretty smart, right?)
- 👀 **Dry Run Preview** - See exactly what will be sent to Monday.com before you commit
- 🎨 **Live Preview** - See your parsed plan before importing

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Run the dev server:**
   ```bash
   npm run dev
   ```

3. **Open your browser:**
   Navigate to `http://localhost:3000`

4. **Get your Monday.com API key:**
   - Go to your Monday.com account
   - Click your profile → Developers → API
   - Copy your API token

5. **Paste your Markdown plan** (or upload a file)

6. **Click "Preview (Dry Run)"** to see what will happen, or just go ahead and **"Import Plan to Monday"**

## How It Works

1. Paste or upload your Markdown project plan
2. The parser extracts:
   - Project title and metadata
   - Phases (H2/H3 headings with "Phase")
   - Tasks from tables
   - Column definitions
   - Status, priority, tags, dependencies
3. Preview what will be created (optional dry run)
4. Import to Monday.com - creates boards, groups, items, and sets all column values

## Markdown Format

Your Markdown should look something like this:

```markdown
# My Awesome Project

**Project:** Cool App
**Status:** In Progress
**Target Stack:** React, TypeScript

## Phase 1: Foundation

### Setup Tasks

| Task | Status | Priority | Service |
|------|--------|----------|---------|
| Setup repo | 🟢 Complete | P0 | Backend |
| Configure CI/CD | 🟡 In Progress | P1 | DevOps |
```

The parser is pretty flexible - it'll figure out most common formats.

## Tech Stack

- **Next.js 14** - Because it's awesome
- **TypeScript** - Type safety, you know?
- **React** - For the UI magic
- **Monday.com GraphQL API** - To make the magic happen

## Development

```bash
# Dev mode
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

## Configuration

Your API key and board settings are stored locally in your browser (localStorage). Nothing gets sent to any server except Monday.com's API.

## License

MIT - Do whatever you want with it!

## Contributing

Found a bug? Have an idea? PRs welcome! 🎉

---

Made with ❤️ for people who love Markdown but need Monday.com

