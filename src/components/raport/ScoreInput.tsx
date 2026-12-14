import { useState, useEffect } from "react";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface ScoreInputProps {
    label: string;
    value: number;
    onChange: (val: number) => void;
    min?: number;
    max?: number;
    disabled?: boolean;
}

export function ScoreInput({ label, value, onChange, min = 10, max = 100, disabled = false }: ScoreInputProps) {
    const [isFocused, setIsFocused] = useState(false);
    const [draftText, setDraftText] = useState<string>(value === 0 ? '' : String(value));

    useEffect(() => {
        if (!isFocused) {
            setDraftText(value === 0 ? '' : String(value));
        }
    }, [value, isFocused]);

    const numericDraft = parseFloat(draftText);
    const isError =
        draftText !== '' && (isNaN(numericDraft) || numericDraft < min || numericDraft > max);

    return (
        <div className="flex items-center justify-between gap-4">
            <Label className="flex-1">{label}</Label>
            <div className="flex flex-col items-end">
                <Input
                    type="number"
                    min={min}
                    max={max}
                    step={1}
                    className={`w-20 text-right [&::-webkit-inner-spin-button]:opacity-100 [&::-webkit-outer-spin-button]:opacity-100 ${
                        isError ? 'border-red-500 focus-visible:ring-red-500' : ''
                    }`}
                    value={isFocused ? draftText : (value === 0 ? '' : value)}
                    disabled={disabled}
                    onFocus={(e) => {
                        setIsFocused(true);
                        setDraftText(value === 0 ? '' : String(value));
                        e.target.select();
                    }}
                    onChange={(e) => {
                        const inputValue = e.target.value;
                        setDraftText(inputValue);

                        if (inputValue === '') {
                            return;
                        }
                        let val = parseFloat(inputValue);
                        if (isNaN(val)) return;

                        if (val > max) {
                            val = max;
                            setDraftText(String(max));
                        }
                        if (val >= min) {
                            onChange(val);
                        }
                    }}
                    onBlur={() => {
                        setIsFocused(false);
                        if (draftText.trim() === '') {
                            if (value !== 0) {
                                onChange(min);
                                setDraftText(String(min));
                            }
                            return;
                        }
                        let val = parseFloat(draftText);
                        if (isNaN(val) || val < min) val = min;
                        if (val > max) val = max;
                        onChange(val);
                        setDraftText(String(val));
                    }}
                />
                {isError && (
                    <span className="text-[10px] text-red-500 mt-0.5">
                        {numericDraft < min ? `Min ${min}` : `Max ${max}`}
                    </span>
                )}
            </div>
        </div>
    );
}
