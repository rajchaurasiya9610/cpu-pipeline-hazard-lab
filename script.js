'use strict';

const PRESETS = {
  raw: {
    name: 'Data hazard / RAW',
    code: [
      'ADD R1, R2, R3',
      'SUB R4, R1, R5',
      'AND R6, R4, R1',
      'OR R7, R6, R3',
      'ADDI R8, R7, 10'
    ].join('\n')
  },
  load: {
    name: 'Load-use hazard',
    code: [
      'LW R1, 0(R2)',
      'ADD R3, R1, R4',
      'SUB R5, R3, R6',
      'SW R5, 4(R2)',
      'ADD R7, R8, R9'
    ].join('\n')
  },
  branch: {
    name: 'Branch stall',
    code: [
      'ADD R1, R2, R3',
      'BEQ R1, R0, TARGET',
      'ADD R4, R5, R6',
      'SUB R7, R8, R9',
      'AND R10, R11, R12'
    ].join('\n')
  },
  clean: {
    name: 'Clean sequence',
    code: [
      'ADD R1, R2, R3',
      'SUB R4, R5, R6',
      'AND R7, R8, R9',
      'OR R10, R11, R12',
      'SW R13, 0(R14)'
    ].join('\n')
  }
};

const STAGES = ['IF', 'ID', 'EX', 'MEM', 'WB'];
const STAGE_CLASS = { IF: 'if', ID: 'id', EX: 'ex', MEM: 'mem', WB: 'wb' };
const elements = {
  programInput: document.getElementById('programInput'),
  lineGutter: document.getElementById('lineGutter'),
  lineCount: document.getElementById('lineCount'),
  inputError: document.getElementById('inputError'),
  loadProgram: document.getElementById('loadProgram'),
  forwardingToggle: document.getElementById('forwardingToggle'),
  modePill: document.getElementById('modePill'),
  modeExplainer: document.getElementById('modeExplainer'),
  stepBack: document.getElementById('stepBack'),
  stepForward: document.getElementById('stepForward'),
  autoPlay: document.getElementById('autoPlay'),
  resetSim: document.getElementById('resetSim'),
  speedSelect: document.getElementById('speedSelect'),
  cycleIndicator: document.getElementById('cycleIndicator'),
  metricCycles: document.getElementById('metricCycles'),
  metricCompleted: document.getElementById('metricCompleted'),
  metricStalls: document.getElementById('metricStalls'),
  metricCpi: document.getElementById('metricCpi'),
  timelineCount: document.getElementById('timelineCount'),
  timelineStatus: document.getElementById('timelineStatus'),
  pipelineHead: document.getElementById('pipelineHead'),
  pipelineBody: document.getElementById('pipelineBody'),
  timelineScroll: document.getElementById('timelineScroll'),
  cycleProgress: document.getElementById('cycleProgress'),
  currentEvent: document.getElementById('currentEvent'),
  eventDetails: document.getElementById('eventDetails'),
  eventLog: document.getElementById('eventLog'),
  logCount: document.getElementById('logCount'),
  instructionCount: document.getElementById('instructionCount'),
  instructionList: document.getElementById('instructionList'),
  guideModal: document.getElementById('guideModal'),
  openGuide: document.getElementById('openGuide'),
  closeGuide: document.getElementById('closeGuide'),
  doneGuide: document.getElementById('doneGuide')
};

let program = [];
let simulation = null;
let currentCycle = 0;
let autoPlayTimer = null;
let activePreset = 'raw';
let forwarding = true;

function normalizeRegister(value) {
  return value.trim().replace(/^\$/, '').toUpperCase();
}

function isRegister(value) {
  return /^[A-Z][A-Z0-9]*$/.test(normalizeRegister(value));
}

function isZeroRegister(register) {
  return ['R0', 'X0', 'ZERO'].includes(register);
}

function parseMemoryBase(operand, lineNumber, originalLine) {
  const match = operand.match(/\(([^)]+)\)/);
  if (match) {
    const base = normalizeRegister(match[1]);
    if (!isRegister(base)) {
      throw new Error(`Line ${lineNumber}: invalid base register in "${originalLine}".`);
    }
    return isZeroRegister(base) ? [] : [base];
  }
  const direct = normalizeRegister(operand);
  if (isRegister(direct)) return isZeroRegister(direct) ? [] : [direct];
  throw new Error(`Line ${lineNumber}: expected an address such as 8(R2) in "${originalLine}".`);
}

function parseInstructionLine(rawLine, lineNumber, id) {
  const withoutComment = rawLine.replace(/#.*/, '').trim();
  if (!withoutComment) return null;

  const match = withoutComment.match(/^([A-Za-z]+)\s*(.*)$/);
  if (!match) throw new Error(`Line ${lineNumber}: could not read an instruction.`);
  const op = match[1].toUpperCase();
  const operandText = match[2].trim();
  const args = operandText ? operandText.split(/\s*,\s*|\s+/).filter(Boolean) : [];
  const instruction = {
    id,
    lineNumber,
    op,
    text: `${op}${operandText ? ` ${operandText}` : ''}`,
    dest: null,
    src: [],
    isLoad: op === 'LW',
    isStore: op === 'SW',
    isBranch: ['BEQ', 'BNE', 'J', 'JAL'].includes(op),
    writesRegister: false
  };

  const requireRegister = (operand, position) => {
    const register = normalizeRegister(operand || '');
    if (!isRegister(register)) {
      throw new Error(`Line ${lineNumber}: expected a register for operand ${position} in "${withoutComment}".`);
    }
    return register;
  };
  const addSource = (register) => {
    if (!isZeroRegister(register)) instruction.src.push(register);
  };
  const setDestination = (register) => {
    instruction.dest = isZeroRegister(register) ? null : register;
    instruction.writesRegister = Boolean(instruction.dest);
  };

  const rType = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'MUL', 'SLT'];
  if (rType.includes(op)) {
    if (args.length !== 3) throw new Error(`Line ${lineNumber}: ${op} requires 3 operands: ${op} Rd, Rs, Rt.`);
    setDestination(requireRegister(args[0], 1));
    addSource(requireRegister(args[1], 2));
    addSource(requireRegister(args[2], 3));
  } else if (op === 'ADDI') {
    if (args.length !== 3) throw new Error(`Line ${lineNumber}: ADDI requires 3 operands: ADDI Rt, Rs, immediate.`);
    setDestination(requireRegister(args[0], 1));
    addSource(requireRegister(args[1], 2));
    if (!/^-?(?:\d+|0x[\da-f]+)$/i.test(args[2])) {
      throw new Error(`Line ${lineNumber}: ADDI's third operand must be an integer immediate.`);
    }
  } else if (op === 'LW' || op === 'SW') {
    if (args.length !== 2) throw new Error(`Line ${lineNumber}: ${op} requires 2 operands: ${op} Rt, offset(Rs).`);
    const valueRegister = requireRegister(args[0], 1);
    const baseSources = parseMemoryBase(args[1], lineNumber, withoutComment);
    baseSources.forEach(addSource);
    if (op === 'LW') setDestination(valueRegister);
    else addSource(valueRegister);
  } else if (op === 'BEQ' || op === 'BNE') {
    if (args.length !== 3) throw new Error(`Line ${lineNumber}: ${op} requires 3 operands: ${op} Rs, Rt, label.`);
    addSource(requireRegister(args[0], 1));
    addSource(requireRegister(args[1], 2));
  } else if (op === 'J' || op === 'JAL') {
    if (args.length !== 1) throw new Error(`Line ${lineNumber}: ${op} requires one target label.`);
    if (op === 'JAL') setDestination('R31');
  } else if (op === 'NOP') {
    if (args.length) throw new Error(`Line ${lineNumber}: NOP does not accept operands.`);
  } else {
    throw new Error(`Line ${lineNumber}: unsupported instruction "${op}". Supported: ADD, SUB, AND, OR, XOR, MUL, SLT, ADDI, LW, SW, BEQ, BNE, J, JAL, NOP.`);
  }

  return instruction;
}

function parseProgram(source) {
  const lines = source.split(/\r?\n/);
  const parsed = [];
  lines.forEach((line, index) => {
    const instruction = parseInstructionLine(line, index + 1, parsed.length);
    if (instruction) parsed.push(instruction);
  });
  if (parsed.length === 0) throw new Error('Enter at least one valid instruction.');
  if (parsed.length > 18) throw new Error('The simulator supports up to 18 instructions per program.');
  return parsed;
}

function producerMatches(instruction, register) {
  return Boolean(instruction && instruction.writesRegister && instruction.dest === register);
}

function detectDataHazard(stages, decodeInstruction, useForwarding) {
  if (!decodeInstruction) return null;
  const exProducer = stages.EX;
  const memProducer = stages.MEM;

  if (useForwarding) {
    const loadUse = decodeInstruction.src.find((register) => exProducer?.isLoad && producerMatches(exProducer, register));
    if (loadUse) return { type: 'load-use', register: loadUse, producer: exProducer };
    return null;
  }

  for (const register of decodeInstruction.src) {
    if (producerMatches(exProducer, register)) return { type: 'raw-no-forward', register, producer: exProducer };
    if (producerMatches(memProducer, register)) return { type: 'raw-no-forward', register, producer: memProducer };
  }
  return null;
}

function detectForwarding(stages, decodeInstruction) {
  if (!decodeInstruction) return [];
  const forwards = [];
  for (const register of decodeInstruction.src) {
    if (producerMatches(stages.EX, register) && !stages.EX.isLoad) {
      forwards.push({ register, producer: stages.EX, path: 'EX/MEM → EX' });
    } else if (producerMatches(stages.MEM, register)) {
      forwards.push({ register, producer: stages.MEM, path: 'MEM/WB → EX' });
    }
  }
  return forwards;
}

function cloneStages(stages) {
  return { IF: stages.IF, ID: stages.ID, EX: stages.EX, MEM: stages.MEM, WB: stages.WB };
}

function hasInstructionsInFlight(stages) {
  return STAGES.some((stage) => Boolean(stages[stage]));
}

function buildSimulation(instructions, useForwarding) {
  let queueIndex = 0;
  let cycleNumber = 0;
  let stages = { IF: instructions[0] || null, ID: null, EX: null, MEM: null, WB: null };
  if (instructions.length) queueIndex = 1;
  const cycles = [];
  const maximumCycles = instructions.length * 12 + 30;

  while ((queueIndex < instructions.length || hasInstructionsInFlight(stages)) && cycleNumber < maximumCycles) {
    cycleNumber += 1;
    const current = cloneStages(stages);
    const events = [];
    const dataHazard = detectDataHazard(current, current.ID, useForwarding);
    const branchInDecode = Boolean(current.ID?.isBranch);
    const branchInExecute = Boolean(current.EX?.isBranch);
    const branchInFetch = Boolean(current.IF?.isBranch);

    if (dataHazard) {
      events.push({
        kind: 'data-stall',
        instructionId: current.ID.id,
        relatedInstructionId: dataHazard.producer.id,
        register: dataHazard.register,
        message: dataHazard.type === 'load-use'
          ? `${current.ID.op} needs ${dataHazard.register}, but ${dataHazard.producer.op} is still completing its memory read.`
          : `${current.ID.op} needs ${dataHazard.register}; ${dataHazard.producer.op} has not written it back yet.`,
        detail: dataHazard.type === 'load-use'
          ? 'The load value is not ready at the start of this EX cycle. The decode stage is held for one cycle and an EX bubble is inserted.'
          : 'Without bypass paths, the value must reach the register file in WB before this instruction can leave ID.'
      });
    } else {
      if (useForwarding) {
        const forwards = detectForwarding(current, current.ID);
        forwards.forEach((forward) => {
          events.push({
            kind: 'forward',
            instructionId: current.ID.id,
            relatedInstructionId: forward.producer.id,
            register: forward.register,
            path: forward.path,
            message: `${forward.path}: ${forward.register} from ${forward.producer.op} to ${current.ID.op}.`,
            detail: `The dependent instruction receives ${forward.register} directly through the ${forward.path} bypass path instead of waiting for register write-back.`
          });
        });
      }

      if (branchInDecode || branchInExecute) {
        const branch = branchInDecode ? current.ID : current.EX;
        events.push({
          kind: 'branch-stall',
          instructionId: branch.id,
          message: `Fetch is paused while ${branch.op} moves through ${branchInDecode ? 'ID' : 'EX'}.`,
          detail: 'This branch model resolves control in EX. Fetch is held for the ID and EX cycles; the following instruction is treated as the branch target.'
        });
      }
    }

    cycles.push({ number: cycleNumber, stages: current, events });

    if (dataHazard) {
      stages = {
        IF: current.IF,
        ID: current.ID,
        EX: null,
        MEM: current.EX,
        WB: current.MEM
      };
      continue;
    }

    const holdFetch = branchInFetch || branchInDecode || branchInExecute;
    stages = {
      IF: null,
      ID: current.IF,
      EX: current.ID,
      MEM: current.EX,
      WB: current.MEM
    };
    if (!holdFetch && queueIndex < instructions.length) {
      stages.IF = instructions[queueIndex];
      queueIndex += 1;
    }
  }

  if (cycleNumber >= maximumCycles && (queueIndex < instructions.length || hasInstructionsInFlight(stages))) {
    throw new Error('The program exceeded the simulator cycle limit. Check the instruction sequence.');
  }
  return { cycles, instructions, forwarding: useForwarding };
}

function setActivePreset(name) {
  activePreset = name;
  document.querySelectorAll('.preset-button').forEach((button) => {
    button.classList.toggle('active', button.dataset.preset === name);
  });
}

function updateEditorGutter() {
  const lines = elements.programInput.value.split(/\r?\n/).length;
  elements.lineGutter.innerHTML = Array.from({ length: lines }, (_, index) => index + 1).join('<br>');
  elements.lineCount.textContent = `${lines} LINE${lines === 1 ? '' : 'S'}`;
}

function stopAutoPlay() {
  if (autoPlayTimer !== null) {
    window.clearInterval(autoPlayTimer);
    autoPlayTimer = null;
  }
  elements.autoPlay.classList.remove('active');
  elements.autoPlay.textContent = '▶▶';
  elements.autoPlay.setAttribute('aria-label', 'Auto-play');
  elements.autoPlay.title = 'Auto-play';
}

function startAutoPlay() {
  if (!simulation || currentCycle >= simulation.cycles.length) return;
  stopAutoPlay();
  elements.autoPlay.classList.add('active');
  elements.autoPlay.textContent = 'Ⅱ';
  elements.autoPlay.setAttribute('aria-label', 'Pause auto-play');
  elements.autoPlay.title = 'Pause auto-play';
  autoPlayTimer = window.setInterval(() => {
    if (currentCycle >= simulation.cycles.length) {
      stopAutoPlay();
      return;
    }
    currentCycle += 1;
    render();
  }, Number(elements.speedSelect.value));
}

function loadProgram(source, presetName = null) {
  stopAutoPlay();
  try {
    const instructions = parseProgram(source);
    const nextForwarding = elements.forwardingToggle.checked;
    const nextSimulation = buildSimulation(instructions, nextForwarding);
    program = instructions;
    simulation = nextSimulation;
    forwarding = nextForwarding;
    currentCycle = Math.min(1, simulation.cycles.length);
    elements.inputError.hidden = true;
    elements.inputError.textContent = '';
    if (presetName) setActivePreset(presetName);
    else setActivePreset(null);
    elements.timelineScroll.scrollLeft = 0;
    render();
    return true;
  } catch (error) {
    elements.inputError.textContent = error.message;
    elements.inputError.hidden = false;
    return false;
  }
}

function countMetrics() {
  const visibleCycles = simulation.cycles.slice(0, currentCycle);
  const completed = new Set();
  let stalls = 0;
  const events = [];
  visibleCycles.forEach((cycle) => {
    if (cycle.stages.WB) completed.add(cycle.stages.WB.id);
    cycle.events.forEach((event) => {
      events.push({ ...event, cycle: cycle.number });
      if (event.kind === 'data-stall' || event.kind === 'branch-stall') stalls += 1;
    });
  });
  return { elapsed: currentCycle, completed: completed.size, stalls, events };
}

function renderMetrics() {
  const metrics = countMetrics();
  elements.metricCycles.textContent = String(metrics.elapsed).padStart(2, '0');
  elements.metricCompleted.innerHTML = `${metrics.completed}<span class="metric-unit"> / ${program.length}</span>`;
  elements.metricStalls.textContent = String(metrics.stalls);
  elements.metricCpi.textContent = metrics.completed ? (metrics.elapsed / metrics.completed).toFixed(2) : '—';
  elements.cycleIndicator.textContent = `T${String(currentCycle).padStart(2, '0')}`;
  elements.cycleProgress.textContent = `Cycle ${currentCycle} of ${simulation.cycles.length}`;
  elements.stepBack.disabled = currentCycle <= 0;
  elements.stepForward.disabled = currentCycle >= simulation.cycles.length;
  elements.timelineCount.textContent = `${program.length} instruction${program.length === 1 ? '' : 's'}`;
  elements.instructionCount.textContent = `${program.length} TOTAL`;

  const allDone = currentCycle >= simulation.cycles.length;
  elements.timelineStatus.classList.toggle('done', allDone);
  elements.timelineStatus.classList.toggle('running', currentCycle > 0 && !allDone);
  elements.timelineStatus.innerHTML = allDone
    ? '<span class="status-dot"></span> COMPLETE'
    : currentCycle > 0 ? '<span class="status-dot"></span> SIMULATING' : '<span class="status-dot"></span> READY TO STEP';
}

function eventMarkerForCycle(cycle) {
  const markers = [];
  const hasDataStall = cycle.events.some((event) => event.kind === 'data-stall');
  const hasBranchStall = cycle.events.some((event) => event.kind === 'branch-stall');
  const hasForward = cycle.events.some((event) => event.kind === 'forward');
  if (hasDataStall) markers.push('<span class="event-mark bubble-mark">EX BUBBLE</span>');
  if (hasBranchStall) markers.push('<span class="event-mark hold-mark">IF HOLD</span>');
  if (hasForward) markers.push('<span class="event-mark forward-mark">BYPASS</span>');
  return markers.join(' ');
}

function renderTimeline() {
  const head = ['<tr><th scope="col">INSTRUCTION</th>'];
  simulation.cycles.forEach((cycle) => {
    const currentClass = cycle.number === currentCycle ? 'current-column' : '';
    head.push(`<th scope="col" class="${currentClass}">T${cycle.number}</th>`);
  });
  head.push('</tr>');
  elements.pipelineHead.innerHTML = head.join('');

  const body = [];
  program.forEach((instruction, index) => {
    body.push(`<tr><td><div class="instruction-cell"><span class="instruction-number">${String(index + 1).padStart(2, '0')}</span><span class="instruction-label" title="${escapeHtml(instruction.text)}">${escapeHtml(instruction.text)}</span></div></td>`);
    simulation.cycles.forEach((cycle) => {
      const stage = STAGES.find((stageName) => cycle.stages[stageName]?.id === instruction.id);
      const hazardEvent = cycle.events.some((event) => event.instructionId === instruction.id && (event.kind === 'data-stall' || event.kind === 'branch-stall'));
      const forwardEvent = cycle.events.some((event) => event.instructionId === instruction.id && event.kind === 'forward');
      const classes = [];
      if (cycle.number > currentCycle) classes.push('future-cell');
      if (cycle.number === currentCycle) classes.push('current-column');
      if (stage && hazardEvent) classes.push('hazard-cell');
      if (stage && forwardEvent) classes.push('forward-cell');
      const chip = stage ? `<span class="stage-chip stage-${STAGE_CLASS[stage]}">${stage}</span>` : '';
      body.push(`<td class="${classes.join(' ')}">${chip}</td>`);
    });
    body.push('</tr>');
  });

  body.push('<tr class="event-row"><td>PIPELINE EVENTS</td>');
  simulation.cycles.forEach((cycle) => {
    const classes = [];
    if (cycle.number > currentCycle) classes.push('future-cell');
    if (cycle.number === currentCycle) classes.push('current-column');
    body.push(`<td class="${classes.join(' ')}">${eventMarkerForCycle(cycle)}</td>`);
  });
  body.push('</tr>');
  elements.pipelineBody.innerHTML = body.join('');
}

function renderCurrentAnalysis() {
  if (currentCycle === 0) {
    elements.currentEvent.innerHTML = '<span class="event-indicator neutral-indicator"></span><div><strong>Ready to simulate</strong><p>Step forward to watch instructions enter the pipeline.</p></div>';
    elements.eventDetails.textContent = 'The five stages work in parallel. Each instruction advances one stage per cycle unless a hazard forces the front of the pipeline to wait.';
    return;
  }

  const cycle = simulation.cycles[currentCycle - 1];
  const events = cycle.events;
  const dataEvent = events.find((event) => event.kind === 'data-stall');
  const branchEvent = events.find((event) => event.kind === 'branch-stall');
  const forwardEvents = events.filter((event) => event.kind === 'forward');
  if (dataEvent) {
    elements.currentEvent.innerHTML = `<span class="event-indicator hazard-indicator"></span><div><strong>RAW hazard · Stall inserted</strong><p>${escapeHtml(dataEvent.message)}</p></div>`;
    elements.eventDetails.textContent = dataEvent.detail;
  } else if (branchEvent) {
    elements.currentEvent.innerHTML = `<span class="event-indicator branch-indicator"></span><div><strong>Control hazard · Fetch held</strong><p>${escapeHtml(branchEvent.message)}</p></div>`;
    elements.eventDetails.textContent = branchEvent.detail;
  } else if (forwardEvents.length) {
    const first = forwardEvents[0];
    elements.currentEvent.innerHTML = `<span class="event-indicator forward-indicator"></span><div><strong>Data forwarded · No stall</strong><p>${escapeHtml(first.message)}</p></div>`;
    elements.eventDetails.textContent = forwardEvents.map((event) => event.detail).join(' ');
  } else if (currentCycle >= simulation.cycles.length) {
    elements.currentEvent.innerHTML = '<span class="event-indicator done-indicator"></span><div><strong>Program completed</strong><p>Every instruction has reached write-back.</p></div>';
    elements.eventDetails.textContent = 'The pipeline is empty. Compare the total cycle count and CPI with forwarding enabled and disabled to see the performance difference.';
  } else {
    const occupying = STAGES.filter((stage) => cycle.stages[stage]).length;
    elements.currentEvent.innerHTML = '<span class="event-indicator neutral-indicator"></span><div><strong>Normal pipeline flow</strong><p>No stall or forwarding event in this cycle.</p></div>';
    elements.eventDetails.textContent = `${occupying} of 5 pipeline stages are occupied. Instructions continue moving one stage per cycle.`;
  }
}

function renderEventLog() {
  const events = countMetrics().events;
  elements.logCount.textContent = `${events.length} EVENT${events.length === 1 ? '' : 'S'}`;
  if (!events.length) {
    elements.eventLog.innerHTML = '<div class="empty-log"><span aria-hidden="true">◎</span><p>No hazard events recorded yet.</p><small>Stalls and bypasses will appear here.</small></div>';
    return;
  }
  elements.eventLog.innerHTML = events.slice().reverse().map((event) => {
    const typeClass = event.kind === 'data-stall' ? 'type-stall' : event.kind === 'branch-stall' ? 'type-branch' : 'type-forward';
    const label = event.kind === 'data-stall' ? 'STALL' : event.kind === 'branch-stall' ? 'BRANCH' : 'BYPASS';
    return `<div class="log-entry"><span class="log-cycle">T${String(event.cycle).padStart(2, '0')}</span><div class="log-message"><strong><span class="log-type ${typeClass}">${label}</span>${escapeHtml(event.message)}</strong><small>${escapeHtml(event.detail)}</small></div></div>`;
  }).join('');
}

function renderInstructionList() {
  const completed = new Set();
  simulation.cycles.slice(0, currentCycle).forEach((cycle) => {
    if (cycle.stages.WB) completed.add(cycle.stages.WB.id);
  });
  elements.instructionList.innerHTML = program.map((instruction, index) => {
    const meta = [];
    if (instruction.dest) meta.push(`writes ${instruction.dest}`);
    if (instruction.src.length) meta.push(`reads ${instruction.src.join(', ')}`);
    if (instruction.isLoad) meta.push('memory load');
    if (instruction.isStore) meta.push('memory store');
    if (instruction.isBranch) meta.push('control transfer');
    const isComplete = completed.has(instruction.id);
    return `<div class="instruction-card ${isComplete ? 'complete' : ''}"><span class="instruction-number">${String(index + 1).padStart(2, '0')}</span><div style="min-width:0"><code>${escapeHtml(instruction.text)}</code><div class="instruction-meta">${escapeHtml(meta.join(' · ') || 'No register dependency')}</div></div><span class="instruction-state">${isComplete ? 'DONE' : 'PENDING'}</span></div>`;
  }).join('');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function render() {
  if (!simulation) return;
  renderMetrics();
  renderTimeline();
  renderCurrentAnalysis();
  renderEventLog();
  renderInstructionList();
}

function updateForwardingMode(reload = true) {
  forwarding = elements.forwardingToggle.checked;
  elements.modePill.textContent = forwarding ? 'BYPASS ON' : 'BYPASS OFF';
  elements.modePill.classList.toggle('off', !forwarding);
  elements.modeExplainer.textContent = forwarding
    ? 'EX/MEM and MEM/WB bypass paths are active. Load-use dependencies still need one bubble.'
    : 'No bypass paths. RAW dependencies wait until the producer writes back to the register file.';
  if (reload && program.length) {
    loadProgram(elements.programInput.value, activePreset);
  }
}

function resetSimulation() {
  stopAutoPlay();
  currentCycle = 0;
  render();
}

function openGuide() {
  elements.guideModal.hidden = false;
  elements.closeGuide.focus();
}

function closeGuide() {
  elements.guideModal.hidden = true;
  elements.openGuide.focus();
}

document.querySelectorAll('.preset-button').forEach((button) => {
  button.addEventListener('click', () => {
    const presetName = button.dataset.preset;
    elements.programInput.value = PRESETS[presetName].code;
    updateEditorGutter();
    loadProgram(elements.programInput.value, presetName);
  });
});

elements.programInput.addEventListener('input', () => {
  updateEditorGutter();
  setActivePreset(null);
  elements.inputError.hidden = true;
});
elements.programInput.addEventListener('scroll', () => {
  elements.lineGutter.scrollTop = elements.programInput.scrollTop;
});
elements.loadProgram.addEventListener('click', () => loadProgram(elements.programInput.value));
elements.forwardingToggle.addEventListener('change', () => updateForwardingMode(true));
elements.stepForward.addEventListener('click', () => {
  stopAutoPlay();
  if (currentCycle < simulation.cycles.length) currentCycle += 1;
  render();
});
elements.stepBack.addEventListener('click', () => {
  stopAutoPlay();
  if (currentCycle > 0) currentCycle -= 1;
  render();
});
elements.autoPlay.addEventListener('click', () => {
  if (autoPlayTimer !== null) stopAutoPlay();
  else startAutoPlay();
});
elements.resetSim.addEventListener('click', resetSimulation);
elements.speedSelect.addEventListener('change', () => {
  if (autoPlayTimer !== null) startAutoPlay();
});
elements.openGuide.addEventListener('click', openGuide);
elements.closeGuide.addEventListener('click', closeGuide);
elements.doneGuide.addEventListener('click', closeGuide);
elements.guideModal.addEventListener('click', (event) => {
  if (event.target === elements.guideModal) closeGuide();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !elements.guideModal.hidden) closeGuide();
  if (elements.guideModal.hidden && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === 'ArrowRight' && document.activeElement !== elements.programInput) elements.stepForward.click();
    if (event.key === 'ArrowLeft' && document.activeElement !== elements.programInput) elements.stepBack.click();
  }
});

// Initialize the default RAW dependency example.
elements.programInput.value = PRESETS.raw.code;
updateEditorGutter();
updateForwardingMode(false);
loadProgram(elements.programInput.value, 'raw');
