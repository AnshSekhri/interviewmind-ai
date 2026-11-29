# AI Agents and Tool Use

## What an agent is

An AI agent runs a language model in a loop. On each step the model decides on an action, usually a tool call, the system executes it, and the result is fed back to the model as an observation. The loop ends when the model decides that the goal is met or when a limit is reached. A single model call that answers a question without taking actions is not an agent.

## Tool calling

Tools are described to the model with a name, a description and a JSON schema for their arguments. The model responds with a structured call, and the application validates the arguments before executing the tool. Clear descriptions and narrow schemas improve reliability. Tool errors should be returned as informative messages so that the model can change its approach instead of repeating the same failing call.

## Controlling loops and cost

Agents can loop, repeating the same tool call without progress. Common safeguards are a maximum number of steps, a token or cost budget, detection of repeated identical calls, and a fallback that hands control to a human or returns a partial result. Traces of every step make it possible to diagnose why an agent got stuck.

## Safe actions

Tools with side effects, such as sending email or modifying a database, need extra protection. Grant each tool only the permissions it needs, validate and constrain arguments with allowlists or parameterised queries, require human confirmation for destructive actions, and keep an audit log of every call. Content returned by tools must be treated as untrusted data because it may contain injected instructions.

## Single agent versus multiple agents

A single agent that reasons and acts in a ReAct style is the simplest design and should be the default. Multi-agent systems split work between specialised agents or run them in parallel, but they add latency, cost and coordination complexity. They are justified only when a measured benefit, such as better accuracy on a specialised sub-task, outweighs those costs.
