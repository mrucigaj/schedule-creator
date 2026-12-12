'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const projectScript = path.join(__dirname, '../assets/project.js');
const context = vm.createContext();
vm.runInContext(fs.readFileSync(projectScript, 'utf8'), context, { filename: projectScript });
const { newProject, parseProject, serializeProject } = vm.runInContext('ScheduleProject', context);

try {
  const project = process.argv.includes('--new')
    ? newProject()
    : parseProject(fs.readFileSync(0, 'utf8'));
  process.stdout.write(serializeProject(project));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
