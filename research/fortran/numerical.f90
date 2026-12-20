program numerical
  implicit none
  integer :: i, result
  integer, dimension(5) :: values
  values = [1, 2, 3, 4, 5]
  result = 0
  do i = 1, 5
     result = result + values(i) * values(i)
  end do
  print *, result
end program numerical
