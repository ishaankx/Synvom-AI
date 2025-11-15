// --- Typescript Interfaces ---
export interface AgentResponse {
    explanation: string;
    refactored_code: string;
    test_function: string; // The JavaScript test function string
}

/**
 * Sleeps for a specified duration in milliseconds.
 */
export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export enum EntryType {
    COMMAND = 'command',
    OUTPUT = 'output',
    AGENT_PLAN = 'agent-plan',
    AGENT_TOOL = 'agent-tool',
    SUCCESS = 'success',
    FAILURE = 'failure',
    ERROR = 'error',
    INFO = 'info',
    SEPARATOR = 'separator', // For colored headings
}

export interface HistoryItem {
    type: EntryType;
    text: string;
}

// --- API Constants and Schema ---
const API_URL: string = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=";
const API_KEY: string = process.env.NEXT_PUBLIC_GEMINI_API_KEY || "";

const structuredSchema = {
    type: "OBJECT",
    properties: {
        "explanation": { "type": "STRING", "description": "A concise explanation of the refactoring, why it was done, and the test plan developed." },
        "refactored_code": { "type": "STRING", "description": "The complete, working refactored JavaScript function based on the goal." },
        "test_function": { "type": "STRING", "description": "A self-contained JavaScript function (e.g., 'function runTests() { assert(func(1, 2) === 3); }') that uses an 'assert' function to verify the core logic." }
    },
    required: ["explanation", "refactored_code", "test_function"],
    propertyOrdering: ["explanation", "refactored_code", "test_function"]
};

// Define a type for the global window object extensions
interface CustomWindow extends Window {
    assert?: (condition: boolean, message?: string) => void;
    [key: string]: unknown;
}

// --- Tool Execution Function ---

export const runCodeTests = (code: string, testFunctionCode: string): { success: boolean, message: string } => {
    // 💡 FIX 1: Check for the explicit SKIP command first
    if (testFunctionCode.trim().toUpperCase() === 'SKIP_TEST') {
        return { 
            success: true, 
            message: "\n\t[TEST SKIPPED] Non-functional/Module code detected. Verification bypassed."
        };
    }

    // Attempt to infer the function name for cleanup
    const funcNameMatch = code.match(/function\s+([a-zA-Z0-9_]+)\s*\(/) || code.match(/const\s+([a-zA-Z0-9_]+)\s*=\s*\(/);
    const funcName = funcNameMatch ? funcNameMatch[1] : 'unknownFunc';

    const log: string[] = [];
    const customWindow = window as unknown as CustomWindow;
    
    customWindow.assert = (condition: boolean, message?: string) => {
        if (!condition) {
            throw new Error(message || `Assertion failed for function: ${funcName}`);
        }
        log.push(`\t[PASS] Test case successful.`);
    };

    try {
        // NOTE: Aggressive cleaning is now handled upstream in page.tsx via cleanCodeString
        // The strings here are assumed to be clean JavaScript.
        const cleanedCode = code.replace(/(\r\n|\r|\n)/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
        const cleanedTestCode = testFunctionCode.replace(/(\r\n|\r|\n)/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
        
        if (cleanedCode.length === 0 || cleanedTestCode.length === 0) {
             throw new Error("Code or Test string is empty after cleaning.");
        }
        
        // 1. Define the function globally using Function constructor
        new Function(cleanedCode)();
        
        // 2. Execute the test function
        new Function('assert', cleanedTestCode)(customWindow.assert);
        
        return { 
            success: true, 
            message: `\n\t[TESTS COMPLETE] All assertions passed for ${funcName}.\n\n\tTest Execution Log:\n${log.join('\n')}`
        };

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        log.push(`\t[FAIL] Test failed with error: ${errorMessage}`);
        
        return { 
            success: false, 
            message: `\n\t[TEST FAILED] Function ${funcName} failed a test.
            \n\tError: ${errorMessage}
            \n\tOriginal Code Length: ${code.length}
            \n\tTest Code Length: ${testFunctionCode.length}`
        };
    } finally {
        delete customWindow.assert;
        if (funcName) {
             delete customWindow[funcName as keyof CustomWindow]; 
        }
    }
};

// --- Agent Orchestration (Main LLM Call) ---

export const refactorAgent = async (
    code: string, 
    goal: string, 
    updateHistory: (newEntry: HistoryItem) => void,
): Promise<AgentResponse | undefined> => {
    
    // Stage 1: Reasoning and Planning (LLM Call)
    updateHistory({ type: EntryType.AGENT_PLAN, text: ">>> [AGENT_PLANNER] Defining Refactoring Strategy and Test Requirements..." });

    // 💡 NEW SYSTEM PROMPT: Instruct the agent to skip testing module/config files.
    const systemPrompt = `You are an Autonomous Code Refactoring Agent specializing in JavaScript and Next.js. Your primary goal is to apply changes and ensure core logic is preserved.
    
    GUIDELINE: If the input code is a MODULE FILE (e.g., contains 'export default', 'import', or 'metadata'), it cannot be run in a sandbox. In this case, you MUST set the 'test_function' output to the string 'SKIP_TEST' and provide only the refactored code and rationale.
    
    For all other executable functions, generate a self-contained JavaScript function (not arrow) named 'runTests' that uses the global 'assert(condition, message)' function. Do NOT define the function being tested within the test_function string.
    
    3. Output: Respond ONLY with the JSON structure provided.`;
    
    const userQuery = `Original Code:\n\n${code}\n\nRefactoring Goal: ${goal}`;

    try {
        const response = await fetch(API_URL + API_KEY, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: userQuery }] }],
                systemInstruction: { parts: [{ text: systemPrompt }] },
                generationConfig: {
                    responseMimeType: "application/json",
                    responseSchema: structuredSchema,
                },
            })
        });

        if (!response.ok) {
            updateHistory({ type: EntryType.ERROR, text: `API Error: HTTP status ${response.status}.` });
             throw new Error(`API Error: HTTP status ${response.status}`);
        }

        const result = await response.json();
        const jsonText = result.candidates?.[0]?.content?.parts?.[0]?.text;

        if (!jsonText) {
            updateHistory({ type: EntryType.ERROR, text: "LLM response was empty or malformed." });
             throw new Error("LLM response was empty or malformed.");
        }
        
        return JSON.parse(jsonText) as AgentResponse;

    } catch (error) {
        // This catch handles network errors or JSON parsing failures
        const errorMessage = error instanceof Error ? error.message : "Unknown API error";
        updateHistory({ type: EntryType.ERROR, text: `FATAL ERROR: LLM call failed. ${errorMessage}` });
        return undefined;
    }
};