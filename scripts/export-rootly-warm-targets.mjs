#!/usr/bin/env node

import { writeRootlyWarmTargetSnapshot } from '../src/rootlyWarmTargetExport.js';

process.stdout.write(`${JSON.stringify(writeRootlyWarmTargetSnapshot(), null, 2)}\n`);
