import React, { useContext, useEffect, useState } from 'react';
import { AppContext } from '../context/AppContext';
import axios from 'axios';
import { toast } from 'react-toastify';
import { useNavigate } from 'react-router-dom';

const Login = () => {
  // Modes: 'Sign Up' | 'Login' | 'Forgot' | 'Reset' | 'Verify'
  const [state, setState] = useState('Sign Up');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tokenInput, setTokenInput] = useState('');

  const navigate = useNavigate();
  const { backendUrl, token, setToken } = useContext(AppContext);

  const onSubmitHandler = async (event) => {
    event.preventDefault();
    try {
      if (state === 'Sign Up') {
        const { data } = await axios.post(backendUrl + '/api/user/register', { name, email, password });
        if (data.success) {
          localStorage.setItem('token', data.token);
          if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
          setToken(data.token);
        } else {
          toast.error(data.message);
        }
      } else if (state === 'Login') {
        const { data } = await axios.post(backendUrl + '/api/user/login', { email, password });
        if (data.success) {
          localStorage.setItem('token', data.token);
          if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
          setToken(data.token);
        } else {
          toast.error(data.message);
        }
      } else if (state === 'Forgot') {
        const { data } = await axios.post(backendUrl + '/api/user/forgot-password', { email });
        toast.info(data.message || 'Check your email for password reset instructions.');
        setState('Reset');
      } else if (state === 'Reset') {
        const { data } = await axios.post(backendUrl + '/api/user/reset-password', {
          token: tokenInput.trim(),
          newPassword: password
        });
        if (data.success) {
          toast.success(data.message);
          setPassword('');
          setTokenInput('');
          setState('Login');
        } else {
          toast.error(data.message);
        }
      } else if (state === 'Verify') {
        const { data } = await axios.post(backendUrl + '/api/user/verify-email', {
          token: tokenInput.trim()
        });
        if (data.success) {
          toast.success(data.message);
          setTokenInput('');
          setState('Login');
        } else {
          toast.error(data.message);
        }
      }
    } catch (error) {
      console.error('Auth error:', error);
      toast.error(error.response?.data?.message || 'An error occurred. Please try again.');
    }
  };

  useEffect(() => {
    if (token) {
      navigate('/');
    }
  }, [token]);

  return (
    <form onSubmit={onSubmitHandler} className='min-h-[80vh] flex items-center'>
      <div className='flex flex-col gap-3 m-auto items-start p-8 min-w-[340px] sm:min-w-96 border rounded-xl text-[#5E5E5E] text-sm shadow-lg bg-white'>
        <p className='text-2xl font-semibold'>
          {state === 'Sign Up'
            ? 'Create Account'
            : state === 'Login'
              ? 'Login'
              : state === 'Forgot'
                ? 'Forgot Password'
                : state === 'Reset'
                  ? 'Reset Password'
                  : 'Verify Email'}
        </p>
        <p>
          {state === 'Sign Up'
            ? 'Please sign up to book appointment'
            : state === 'Login'
              ? 'Please log in to book appointment'
              : state === 'Forgot'
                ? 'Enter your email to request a reset token'
                : state === 'Reset'
                  ? 'Enter your reset token and new password'
                  : 'Enter your verification token'}
        </p>

        {state === 'Sign Up' && (
          <div className='w-full'>
            <p>Full Name</p>
            <input
              onChange={(e) => setName(e.target.value)}
              value={name}
              className='border border-[#DADADA] rounded w-full p-2 mt-1'
              type='text'
              required
            />
          </div>
        )}

        {(state === 'Sign Up' || state === 'Login' || state === 'Forgot') && (
          <div className='w-full'>
            <p>Email</p>
            <input
              onChange={(e) => setEmail(e.target.value)}
              value={email}
              className='border border-[#DADADA] rounded w-full p-2 mt-1'
              type='email'
              required
            />
          </div>
        )}

        {(state === 'Reset' || state === 'Verify') && (
          <div className='w-full'>
            <p>{state === 'Reset' ? 'Reset Token' : 'Verification Token'}</p>
            <input
              onChange={(e) => setTokenInput(e.target.value)}
              value={tokenInput}
              className='border border-[#DADADA] rounded w-full p-2 mt-1'
              type='text'
              required
            />
          </div>
        )}

        {(state === 'Sign Up' || state === 'Login' || state === 'Reset') && (
          <div className='w-full'>
            <p>{state === 'Reset' ? 'New Password' : 'Password'}</p>
            <input
              onChange={(e) => setPassword(e.target.value)}
              value={password}
              className='border border-[#DADADA] rounded w-full p-2 mt-1'
              type='password'
              required
            />
          </div>
        )}

        <button className='bg-primary text-white w-full py-2 my-2 rounded-md text-base'>
          {state === 'Sign Up'
            ? 'Create account'
            : state === 'Login'
              ? 'Login'
              : state === 'Forgot'
                ? 'Request Reset Token'
                : state === 'Reset'
                  ? 'Update Password'
                  : 'Verify Email'}
        </button>

        {state === 'Sign Up' && (
          <p>
            Already have an account?{' '}
            <span onClick={() => setState('Login')} className='text-primary underline cursor-pointer'>
              Login here
            </span>
          </p>
        )}
        {state === 'Login' && (
          <div className='space-y-1 text-xs w-full'>
            <p>
              Create a new account?{' '}
              <span onClick={() => setState('Sign Up')} className='text-primary underline cursor-pointer'>
                Click here
              </span>
            </p>
            <p className='flex gap-3 pt-1'>
              <span onClick={() => setState('Forgot')} className='text-primary underline cursor-pointer'>
                Forgot password?
              </span>
              <span onClick={() => setState('Verify')} className='text-primary underline cursor-pointer'>
                Verify email
              </span>
            </p>
          </div>
        )}
        {(state === 'Forgot' || state === 'Reset' || state === 'Verify') && (
          <p>
            Back to{' '}
            <span onClick={() => setState('Login')} className='text-primary underline cursor-pointer'>
              Login
            </span>
          </p>
        )}
      </div>
    </form>
  );
};

export default Login;
