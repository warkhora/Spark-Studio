## What's new in Spark Studio 7.1: smart quotas, local models and a free Cloud GPU

**A monthly budget, from $0 to $100,000.** Pick Free ($0), $5, $20, $100, $200 or any amount in setup or at the top of Settings, Usage & Budget. Spark counts every request to a hundredth of a cent and shows what's left this month. From the monthly amount it derives a weekly quota (the month ÷ 4.33) and a 12-hour quota (a seventh of the week).

**Usage & Budget, quotas first.** Clicking the bar under the message box now opens the quota overview at the top of the page: the 12-hour and weekly bars, the monthly budget and the pace forecast, above the per-app breakdown.

**A pace line on every bar.** On the 12-hour bar the line sits at 50% for the first six hours, then moves steadily to 100% at the reset. On the weekly bar it steps a seventh further each day. It's white on dark themes and charcoal on light ones. Above the bars Spark says how it looks: plenty of headroom, on track, or when it will run out at this pace ("runs out Friday afternoon").

**Pause at 100%, then your call.** When the 12-hour or weekly quota is reached, Spark finishes the step it's on, pauses and sends a system notification. A red Continue anyway button lifts the cap until that window resets, and the bar shows how far past the target you went (118% used).

**Local models.** Ollama and LM Studio are found on their usual ports and connected in one click, with their model lists. Any other OpenAI-compatible server on your machine or network works too. All of them are counted at $0 and keep working on the Free plan.

**Connect Cloud GPU.** Copy one cell into a free Google Colab notebook: it runs an open model on the GPU behind a token check and prints a tunnel URL. Paste the URL and token into Spark Studio, and use the model like any other, at $0.

Also in 7.0: the Spark Cowork Suite, with Docs, Slides, Sheets, Motion, SpeedMail and Canvas sharing one co-creator.
