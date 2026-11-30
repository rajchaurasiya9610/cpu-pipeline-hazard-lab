# CPU Pipeline Hazard Lab

An interactive five-stage CPU pipeline simulator for exploring instruction execution, read-after-write (RAW) data hazards, forwarding, and branch stalls.

## Features

- Step forward and backward through clock cycles, or use auto-play with adjustable speed.
- View the IF, ID, EX, MEM, and WB stages in a cycle-by-cycle pipeline matrix.
- Compare forwarding/bypassing with no-forwarding stall behavior.
- Inspect data hazards, load-use bubbles, branch fetch stalls, and forwarding events.
- Track total cycles, completed instructions, inserted stalls, and CPI.
- Load preset programs or enter a custom instruction sequence.

## Controls and instruction format

- **Step forward / Step back:** Move one clock cycle at a time.
- **Auto-play:** Run the simulation automatically. Choose a playback speed from the selector.
- **Reset:** Return to the beginning of the current simulation.
- **Data forwarding:** Toggle EX/MEM and MEM/WB bypass paths on or off.
- **Arrow keys:** Use Left and Right to move between cycles.

Supported instructions: `ADD`, `SUB`, `AND`, `OR`, `XOR`, `MUL`, `SLT`, `ADDI`, `LW`, `SW`, `BEQ`, `BNE`, `J`, `JAL`, and `NOP`. Enter one instruction per line. Register names such as `R1`, `R2`, or `T0` are accepted. Memory operands use the format `offset(Rs)`, such as `8(R2)`. Lines may contain comments beginning with `#`.

The simulator models an in-order pipeline and assumes the register file writes during the first half of WB before ID reads during the second half. Branches are treated as taken, fetch pauses for two cycles while a branch moves through ID and EX, and the next instruction is treated as the branch target. It models pipeline timing and hazards rather than executing register or memory values.

## GitHub Pages hosting

This project uses only static HTML, CSS, and JavaScript. Upload `index.html`, `style.css`, `script.js`, and `README.md` to the root of a GitHub repository. In **Settings → Pages**, select **Deploy from a branch**, choose the `main` branch and the `/(root)` folder, then save.
