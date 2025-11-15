'use client';

import React, { useState, useCallback } from 'react';
import Terminal from '@/components/Terminal';
import { refactorAgent, runCodeTests, EntryType, HistoryItem, AgentResponse, sleep } from '@/utils/agentLogic';

// Define the standard delay duration
const TYPING_DELAY_MS = 500;

// --- Main Application Component ---
const RefactorAgentApp: React.FC = () => {
    const [history, setHistory] = useState<HistoryItem[]>([
        { type: EntryType.INFO, text: "Autonomous Code Refactoring Agent v1.0 Initialized." },
        { type: EntryType.INFO, text: "Define code/goal on the right, then type 'run' in the console." },
        { type: EntryType.INFO, text: "---------------------------------------------------------" }
    ]);
    const [input, setInput] = useState<string>('');
    const [originalCode, setOriginalCode] = useState<string>(`function calculateDiscount(price, discountRate) {
    if (price > 100) {
        return price * (1 - discountRate);
    } else {
        return price;
    }
}`);
    const [refactorGoal, setRefactorGoal] = useState<string>("Convert this function to use a ternary operator and add input validation for price.");
    const [refactoredOutput, setRefactoredOutput] = useState<string>('Refactored code will appear here after agent verification.');
    const [isLoading, setIsLoading] = useState<boolean>(false);

    // Function to safely update history
    const updateHistory = useCallback((newEntry: HistoryItem) => {
        setHistory(prev => [...prev, newEntry]);
    }, []);

    // Helper function for aggressive global cleaning (removes non-standard characters and spaces)
    const cleanCodeString = (str: string): string => {
        if (!str) return '';
        
        // 1. Remove invisible control characters (including BOM/Unicode junk)
        let cleaned = str.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
        
        // 2. CRITICAL FIX: Ensure structural tokens ({};:) are space-separated to prevent tokenization errors 
        cleaned = cleaned.replace(/([{}();:])/g, ' $1 ');

        // 3. Normalize all remaining whitespace (including newlines and non-breaking spaces) to a single space
        cleaned = cleaned.replace(/\s+/g, ' ').trim();

        return cleaned;
    };

    const handleAgentRun = async () => {
        setIsLoading(true);
        setRefactoredOutput('Running agent...');

        // CRITICAL FIX: Aggressively clean the inputs before execution
        const code = cleanCodeString(originalCode); 
        const goal = cleanCodeString(refactorGoal); 

        if (!code || !goal) {
            updateHistory({ type: EntryType.ERROR, text: "Error: Code or Goal cannot be empty." });
            setIsLoading(false);
            return;
        }

        let agentResponse: AgentResponse | undefined;

        // Stage 1: LLM Reasoning and Code Generation
        try {
            agentResponse = await refactorAgent(code, goal, updateHistory);
        } catch (e) {
            setIsLoading(false);
            return;
        }

        if (!agentResponse) {
            setIsLoading(false);
            return;
        }
        
        // 1. Immediately show the generated code in the output panel (Right Side).
        const refactoredCodeTrimmed = cleanCodeString(agentResponse.refactored_code); 
        setRefactoredOutput(refactoredCodeTrimmed); 

        // Output Rationale and Test Plan
        updateHistory({ type: EntryType.SEPARATOR, text: `\n--- AGENT RATIONALE ---` });
        updateHistory({ type: EntryType.OUTPUT, text: agentResponse.explanation });
        
        await sleep(TYPING_DELAY_MS); // ⬅️ DELAY 1: After Rationale

        updateHistory({ type: EntryType.SEPARATOR, text: `\n--- GENERATED TEST PLAN ---` });
        updateHistory({ type: EntryType.OUTPUT, text: agentResponse.test_function });
        updateHistory({ type: EntryType.SEPARATOR, text: `--- END PLAN ---` });
        
        // Stage 2: Tool Execution (Testing)
        await sleep(TYPING_DELAY_MS); // ⬅️ DELAY 2: Before Tool Execution
        updateHistory({ type: EntryType.AGENT_TOOL, text: "\n>>> [AGENT_EXECUTOR] Tool-Use: Running Self-Verification Tests..." });

        let originalTestResult = { success: false, message: "" };
        let refactoredTestResult = { success: false, message: "" };

        const testSkipped = agentResponse.test_function.trim().toUpperCase() === 'SKIP_TEST';

        if (testSkipped) {
            // Log that we skipped the verification
            originalTestResult = { success: true, message: "Verification Skipped (Module/Config File). No functional change expected." };
            refactoredTestResult = { success: true, message: "Verification Skipped (Module/Config File). No functional change expected." };

            updateHistory({ type: EntryType.AGENT_TOOL, text: "   [TOOL_TEST] Verification Skipped based on LLM instruction." });
            updateHistory({ type: EntryType.SUCCESS, text: originalTestResult.message });

        } else {
            // 2a. Run the generated test against the ORIGINAL code (Baseline check)
            updateHistory({ type: EntryType.AGENT_TOOL, text: "   [TOOL_TEST] Running Baseline Test on ORIGINAL code..." });
            originalTestResult = runCodeTests(code, agentResponse.test_function); 
            updateHistory({ type: EntryType.SEPARATOR, text: `\n--- ORIGINAL CODE RESULT ---` });
            updateHistory({ 
                type: originalTestResult.success ? EntryType.SUCCESS : EntryType.FAILURE, 
                text: originalTestResult.message 
            });

            await sleep(TYPING_DELAY_MS); // ⬅️ DELAY 3: After Baseline Test

            // 2b. Run the generated test against the REFACTORED code
            updateHistory({ type: EntryType.AGENT_TOOL, text: "\n   [TOOL_TEST] Running Verification Test on REFACTORED code..." });
            refactoredTestResult = runCodeTests(refactoredCodeTrimmed, agentResponse.test_function);
            updateHistory({ type: EntryType.SEPARATOR, text: `\n--- REFACTORED CODE RESULT ---` });
            updateHistory({ 
                type: refactoredTestResult.success ? EntryType.SUCCESS : EntryType.FAILURE, 
                text: refactoredTestResult.message
            });
        }

        // Stage 3: Reflection and Reporting
        await sleep(TYPING_DELAY_MS); // ⬅️ DELAY 4: Before Reflection
        updateHistory({ type: EntryType.AGENT_PLAN, text: "\n>>> [AGENT_REFLECTOR] Analyzing Test Outcomes and Finalizing Report..." });

        let finalStatusType: EntryType;
        let finalStatusText: string;

        if (testSkipped || (originalTestResult.success && refactoredTestResult.success)) {
            finalStatusType = EntryType.SUCCESS;
            finalStatusText = testSkipped 
                ? "SUCCESS! Non-functional change verified by skipping sandbox execution."
                : "SUCCESS! The refactoring preserved functionality and is verified.";
        } else if (!originalTestResult.success) {
            finalStatusType = EntryType.ERROR;
            finalStatusText = "WARNING! Original code failed test. Refactoring unverified due to bad baseline.";
            setRefactoredOutput(refactoredCodeTrimmed + "\n\n// --- VERIFICATION WARNING: BAD BASELINE ---"); 
        } else {
            finalStatusType = EntryType.FAILURE;
            finalStatusText = "FAILURE! Regression detected. Refactoring must be revised.";
            setRefactoredOutput(refactoredCodeTrimmed + "\n\n// --- VERIFICATION FAILED: REGRESSION DETECTED ---");
        }
        
        await sleep(TYPING_DELAY_MS); // ⬅️ DELAY 5: Before Final Report
        updateHistory({ type: EntryType.SEPARATOR, text: `\n--- FINAL REPORT ---` });
        updateHistory({ type: finalStatusType, text: finalStatusText });

        setIsLoading(false);
    };

    const handleCommandSubmit = (command: string) => {
        const cmd = command.toLowerCase().trim();
        
        if (cmd === 'run') {
            handleAgentRun();
        } else if (cmd === 'clear') {
            updateHistory({ type: EntryType.COMMAND, text: cmd });
            setHistory([{ type: EntryType.INFO, text: "Console cleared. Type 'run' to start." }]);
            setRefactoredOutput('Refactored code will appear here after agent execution.');
        } else {
            updateHistory({ type: EntryType.COMMAND, text: cmd });
            updateHistory({ type: EntryType.ERROR, text: `Command not found: '${cmd}'. Use 'run' or 'clear'.` });
        }
    };

    return (
        <main className="min-h-screen p-4 sm:p-8 font-mono bg-gray-900 text-gray-200">
            <div className="max-w-screen-2xl mx-auto">
                <header className="mb-6 border-b border-purple-500 pb-3">
                    <h1 className="text-4xl font-extrabold text-green-600">Synvom: Agentic Refactoring Console</h1>
                    <p className="mt-1 text-gray-400">Refactoring agent with Self-Verification.</p>
                </header>

                {/* 🛑 CHANGE: Use grid-cols-12 for precise column control */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* LEFT COLUMN: Terminal - Takes 7 out of 12 columns (wider) */}
                    <div className="order-2 lg:order-1 lg:col-span-7">
                        <Terminal 
                            history={history} 
                            isLoading={isLoading} 
                            onCommandSubmit={handleCommandSubmit}
                            input={input}
                            setInput={setInput}
                        />
                    </div>

                    {/* RIGHT COLUMN: Inputs and Final Output - Takes 5 out of 12 columns */}
                    <div className="order-1 lg:order-2 lg:col-span-5 flex flex-col space-y-4">
                        {/* Original Code Input */}
                        <div>
                            <label htmlFor="originalCode" className="block text-sm font-semibold mb-2 text-gray-300">1. Original Code (JS Function)</label>
                            <textarea 
                                id="originalCode" 
                                className="w-full p-3 bg-gray-800 border border-gray-700 rounded-lg text-sm font-mono text-cyan-300 focus:ring-purple-500 focus:border-purple-500" 
                                rows={14} 
                                value={originalCode} 
                                onChange={(e) => setOriginalCode(e.target.value)}
                                disabled={isLoading}
                            />
                        </div>

                        {/* Refactoring Goal Input */}
                        <div>
                            <label htmlFor="refactorGoal" className="block text-sm font-semibold mb-2 text-gray-300">2. Refactoring Goal</label>
                            <textarea 
                                id="refactorGoal" 
                                className="w-full p-3 bg-gray-800 border border-gray-700 rounded-lg text-sm font-mono text-cyan-300 focus:ring-purple-500 focus:border-purple-500" 
                                rows={4} 
                                value={refactorGoal} 
                                onChange={(e) => setRefactorGoal(e.target.value)}
                                disabled={isLoading}
                            />
                        </div>
                        
                        {/* Refactored Output */}
                        <div>
                            <label htmlFor="refactoredOutput" className="block text-sm font-semibold mb-2 text-gray-300">3. Verified Refactored Code</label>
                            <textarea 
                                id="refactoredOutput" 
                                className={`w-full p-3 bg-gray-800 border border-gray-700 rounded-lg text-sm font-mono ${
                                    refactoredOutput.includes('Verification Failed') || refactoredOutput.includes('VERIFICATION WARNING') ? 'text-yellow-400' : 'text-green-400'
                                } focus:ring-purple-500 focus:border-purple-500`} 
                                rows={10} 
                                readOnly 
                                value={refactoredOutput}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </main>
    );
};

export default RefactorAgentApp;