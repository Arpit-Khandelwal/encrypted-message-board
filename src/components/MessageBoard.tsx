'use client';

import { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import { useArciumProvider } from 'arcium-frontend-sdk/react';
import { executeEncryptedCall } from 'arcium-frontend-sdk';
import { PublicKey, Keypair, SystemProgram } from '@solana/web3.js';
import { Program, AnchorProvider, Idl } from '@coral-xyz/anchor';
import idl from '../idl.json';

const WalletMultiButton = dynamic(
  () => import('@solana/wallet-adapter-react-ui').then((mod) => mod.WalletMultiButton),
  { ssr: false }
);

import ProgressSteps from './ProgressSteps';

const PROGRAM_ID = new PublicKey(idl.address);

export default function MessageBoard() {
  const { connected, publicKey, signTransaction, signAllTransactions } = useWallet();
  const { connection } = useConnection();
  const { provider: arciumProvider, isReady: providerReady } = useArciumProvider();
  
  const [boardPubkey, setBoardPubkey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'initializing' | 'processing' | 'success' | 'error'>('idle');
  const [myPosts, setMyPosts] = useState<string[]>([]);
  const [logs, setLogs] = useState<string[]>([]);

  const addLog = (msg: string) => setLogs(prev => [...prev, `${new Date().toLocaleTimeString()}: ${msg}`]);

  useEffect(() => {
    const saved = localStorage.getItem('message_board_pubkey');
    if (saved) setBoardPubkey(saved);
  }, []);

  const anchorProvider = useMemo(() => {
    if (!connected || !publicKey || !signTransaction || !signAllTransactions) return null;
    return new AnchorProvider(connection, {
        publicKey,
        signTransaction,
        signAllTransactions
    }, { preflightCommitment: 'processed' });
  }, [connected, publicKey, connection, signTransaction, signAllTransactions]);

  const initializeBoard = async () => {
    if (!anchorProvider) return;
    try {
        setStatus('initializing');
        addLog('Initializing Message Board...');
        const program = new Program(idl as Idl, anchorProvider);
        const boardKeypair = Keypair.generate();
        
        await program.methods.initializeBoard()
            .accounts({
                board: boardKeypair.publicKey,
                payer: anchorProvider.publicKey,
                systemProgram: SystemProgram.programId,
            })
            .signers([boardKeypair])
            .rpc();

        const pubkeyStr = boardKeypair.publicKey.toString();
        setBoardPubkey(pubkeyStr);
        localStorage.setItem('message_board_pubkey', pubkeyStr);
        addLog(`Board Initialized: ${pubkeyStr}`);
        setStatus('idle');
    } catch (err: any) {
        console.error(err);
        addLog(`Init Error: ${err.message}`);
        setStatus('error');
    }
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connected || !providerReady || !arciumProvider || !boardPubkey) return;

    if (message.length > 8) {
        addLog("Error: Message too long (Max 8 chars for u64)");
        setStatus('error');
        return;
    }

    try {
      setStatus('processing');
      
      // Encode string to BigInt
      let encoded = BigInt(0);
      for (let i = 0; i < message.length; i++) {
          encoded = (encoded << 8n) + BigInt(message.charCodeAt(i));
      }

      addLog(`Encrypting "${message}" (${encoded})...`);

      const txResult = await executeEncryptedCall({
        provider: arciumProvider,
        programId: PROGRAM_ID.toString(),
        compDefOffset: 'post_message',
        values: [encoded],
        // @ts-ignore
        accounts: {
            board: new PublicKey(boardPubkey)
        },
        computeBudget: { cuPriceMicro: 1000, cuLimit: 1_400_000 },
      });

      addLog(`Post submitted! Sig: ${txResult.signature.slice(0, 8)}...`);
      setMyPosts(prev => [message, ...prev]);
      setStatus('success');
      setMessage('');
      setTimeout(() => setStatus('idle'), 3000);

    } catch (err: any) {
      console.error(err);
      addLog(`Error: ${err.message}`);
      setStatus('error');
    }
  };

  const steps = ['Encrypt Message', 'Submit Tx', 'Update Board'];
  let currentStep = 0;
  if (status === 'processing') currentStep = 1;
  else if (status === 'success') currentStep = 3;
  else if (status === 'idle') currentStep = -1;

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-teal-400 to-cyan-600">
            Encrypted Short Message Board
        </h1>
        <WalletMultiButton />
      </div>

      <div className="grid md:grid-cols-2 gap-8">
        {/* Post Form */}
        <div className="space-y-6">
            <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-lg border border-teal-100 dark:border-teal-900">
                <h2 className="text-xl font-semibold mb-4 text-gray-800 dark:text-gray-200">Post Message</h2>
                {!connected ? (
                    <p className="text-gray-500 italic">Connect wallet to post.</p>
                ) : !boardPubkey ? (
                    <div className="text-center">
                        <button 
                            onClick={initializeBoard}
                            disabled={status === 'initializing'}
                            className="bg-teal-600 hover:bg-teal-700 text-white font-bold py-2 px-4 rounded transition-colors"
                        >
                            {status === 'initializing' ? 'Initializing...' : 'Initialize Board'}
                        </button>
                    </div>
                ) : (
                    <form onSubmit={handlePost}>
                        <div className="mb-4">
                            <label className="block text-gray-700 text-sm font-bold mb-2 text-gray-700 dark:text-gray-300">
                                Short Message (Max 8 chars)
                            </label>
                            <input 
                                type="text"
                                value={message}
                                maxLength={8}
                                onChange={(e) => setMessage(e.target.value)}
                                className="w-full p-3 border rounded-lg dark:bg-gray-700 dark:border-gray-600 focus:ring-2 focus:ring-teal-500 outline-none font-mono text-center text-xl tracking-widest text-gray-900 dark:text-white"
                                placeholder="HELLO"
                                required
                            />
                        </div>

                        {status !== 'idle' && status !== 'initializing' && (
                            <ProgressSteps 
                                currentStep={currentStep} 
                                steps={steps} 
                                status={status === 'error' ? 'error' : status === 'success' ? 'success' : 'processing'} 
                            />
                        )}

                        <button 
                            type="submit"
                            disabled={status === 'processing' || !message}
                            className="w-full bg-teal-500 hover:bg-teal-600 text-white font-bold py-3 px-6 rounded-lg shadow-md disabled:opacity-50 transition-all flex items-center justify-center"
                        >
                            {status === 'processing' ? 'Processing...' : 'Post Securely'}
                        </button>
                        <div className="text-xs text-center text-gray-400 mt-2">
                             Board: {boardPubkey.slice(0,6)}...
                             <button type="button" onClick={() => {localStorage.removeItem('message_board_pubkey'); setBoardPubkey(null)}} className="ml-2 text-red-500 hover:underline">Reset Board</button>
                        </div>
                    </form>
                )}
            </div>

            <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-lg border border-gray-100 dark:border-gray-700">
                <h2 className="text-xl font-semibold mb-4 text-gray-800 dark:text-gray-200">My Local Posts</h2>
                {myPosts.length === 0 ? (
                    <p className="text-gray-400 text-sm italic">You haven't posted anything in this session.</p>
                ) : (
                    <div className="space-y-3 max-h-60 overflow-y-auto">
                        {myPosts.map((post, i) => (
                            <div key={i} className="p-3 bg-gray-50 dark:bg-gray-700 rounded border-l-4 border-teal-500 text-sm text-gray-700 dark:text-gray-300 font-mono">
                                {post}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>

        {/* Logs */}
        <div className="bg-gray-900 text-green-400 p-4 rounded-xl font-mono text-xs h-full overflow-y-auto shadow-inner border border-gray-800">
            <div className="text-gray-500 mb-2 border-b border-gray-800 pb-1 font-bold">System Logs</div>
            {logs.length === 0 && <span className="text-gray-700 italic">System ready.</span>}
            {logs.map((l, i) => <div key={i} className="mb-1 break-words">{l}</div>)}
        </div>
      </div>
    </div>
  );
}