# spark

Spark Studio in the terminal: an AI agent that works in the folder you're in.

    spark                              start a conversation
    spark "build a landing page"       do one thing, then exit
    spark update                       get the newest version
    spark --help

In a conversation, `@file` sends a file along, `!command` runs one, `/undo` takes back what Spark
changed, and `/help` lists the rest.

It uses the providers you set up in the Spark Studio app. Without the app, set a key in the
terminal first: `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`,
`ARENA_API_KEY` or `OPENAI_API_KEY`.

https://sparkstudioai.vercel.app
