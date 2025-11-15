import React, { useRef, useEffect, useCallback, ChangeEvent, KeyboardEvent } from 'react';
import { EntryType, HistoryItem } from '@/utils/agentLogic';

interface TerminalProps {
    history: HistoryItem[];
    isLoading: boolean;
    onCommandSubmit: (command: string) => void;
    input: string;
    setInput: React.Dispatch<React.SetStateAction<string>>;
}

const Terminal: React.FC<TerminalProps> = ({ history, isLoading, onCommandSubmit, input, setInput }) => {
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    // Auto-scroll to the bottom of the terminal
    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, []);

    useEffect(scrollToBottom, [history]);
    
    // Focus the input when not loading
    useEffect(() => {
        if (!isLoading) {
            inputRef.current?.focus();
        }
    }, [isLoading]);

    const getTextColor = (type: EntryType): string => {
        switch (type) {
            case EntryType.COMMAND:
            case EntryType.INFO:
                return 'text-yellow-400';
            case EntryType.AGENT_PLAN:
                return 'text-purple-400';
            case EntryType.AGENT_TOOL:
                return 'text-cyan-400';
            case EntryType.SEPARATOR:
                return 'text-indigo-400 font-bold'; 
            case EntryType.SUCCESS:
                return 'text-green-500 font-bold';
            case EntryType.FAILURE:
            case EntryType.ERROR:
                return 'text-red-500 font-bold';
            default:
                return 'text-gray-200'; // White/Gray content
        }
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            onCommandSubmit(input);
            setInput('');
        }
    };

    return (
        // 🛑 CRITICAL CHANGE: Use bg-black for a true terminal look.
        <div className="bg-black p-4 h-[700px] overflow-y-scroll rounded-lg border border-green-500 shadow-2xl">
            {history.map((entry, index) => (
                <div key={index} className={`whitespace-pre-wrap ${getTextColor(entry.type)} leading-snug`}>
                    {entry.type === EntryType.COMMAND ? (
                        // Linux Root Path Style (Green text)
                        <span className="text-green-500 mr-2 font-bold">user@refactor-agent:~$ <span className="text-gray-200">{entry.text}</span></span>
                    ) : (
                        entry.text
                    )}
                </div>
            ))}
            {isLoading && (
                <div className="text-green-500 font-bold animate-pulse mt-1">
                    [AGENT_RUNNING] Processing...
                </div>
            )}
            {!isLoading && (
                 <div className="flex mt-1 items-center">
                    <span className="text-green-500 font-bold mr-2">user@refactor-agent:~$</span>
                    <input
                        ref={inputRef}
                        type="text"
                        // Input background must also be transparent to show the black background
                        className="flex-grow bg-transparent outline-none text-gray-200"
                        value={input}
                        onChange={(e: ChangeEvent<HTMLInputElement>) => setInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        disabled={isLoading}
                    />
                </div>
            )}
            <div ref={messagesEndRef} />
        </div>
    );
};

export default Terminal;