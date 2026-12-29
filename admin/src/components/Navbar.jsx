import React, { useContext } from 'react';
import axios from 'axios';
import { assets } from '../assets/assets';
import { AdminContext } from '../context/AdminContext';
import { DoctorContext } from '../context/DoctorContext';
import { useNavigate } from 'react-router-dom';

const Navbar = () => {

  const { aToken, setAToken, backendUrl } = useContext(AdminContext);
  const { dToken, logoutDoctor } = useContext(DoctorContext);

  const navigate = useNavigate();

  const logout = async () => {
    try {
      if (aToken) {
        await axios.post(`${backendUrl}/api/admin/logout`, {}, { headers: { aToken } });
      } else if (dToken) {
        await axios.post(`${backendUrl}/api/doctor/logout`, {}, { headers: { dToken } });
      }
    } catch {
      // Proceed with local cleanup even if session already expired
    } finally {
      if (aToken) {
        setAToken('');
        localStorage.removeItem('aToken');
        localStorage.removeItem('aRefreshToken');
      }
      if (dToken) {
        logoutDoctor();
      }
      navigate('/');
    }
  };

  return (
    <div className='flex justify-between items-center px-4 sm:px-10 py-3 border-b bg-white'>
      <div className='flex items-center gap-2 text-xs'>
        <img className='w-36 sm:w-40 cursor-pointer' src={assets.admin_logo} alt="" />
        <p className='border px-2.5 py-0.5 rounded-full border-gray-500 text-gray-600'>{aToken ? 'Admin' : 'Doctor'}</p>
      </div>

      <button onClick={logout} className='bg-primary text-white text-sm px-10 py-2 rounded-full'>Logout</button>

    </div>
  );
};

export default Navbar;
